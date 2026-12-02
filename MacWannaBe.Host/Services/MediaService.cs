using System.IO;
using global::Windows.Media.Control;
using global::Windows.Storage.Streams;

namespace MacWannaBe.Host.Services;

public sealed record MediaTrackSnapshot(
    string title,
    string artist,
    string album,
    string? coverUrl,
    bool isPlaying,
    double positionSec,
    double durationSec,
    double playbackRate,
    long positionTimestampMs);

public sealed class MediaService
{
    private const double TrackTransitionGraceSeconds = 6.5;

    private readonly object _sessionLock = new();
    private GlobalSystemMediaTransportControlsSessionManager? _manager;
    private GlobalSystemMediaTransportControlsSession? _hookedSession;
    private string _cachedTrackKey = string.Empty;
    private string? _cachedCoverDataUrl;
    private MediaTrackSnapshot? _lastValidTrack;
    private DateTimeOffset _lastValidTrackUtc = DateTimeOffset.MinValue;

    public event Action? MediaChanged;

    private async Task<GlobalSystemMediaTransportControlsSessionManager?> EnsureManagerAsync()
    {
        if (_manager is not null) return _manager;
        try
        {
            var mgr = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            if (mgr is not null)
            {
                mgr.CurrentSessionChanged += OnCurrentSessionChanged;
                _manager = mgr;
                HookSession(PickActiveSession(mgr));
            }
        }
        catch
        {
            _manager = null;
        }
        return _manager;
    }

    private void OnCurrentSessionChanged(
        GlobalSystemMediaTransportControlsSessionManager sender,
        CurrentSessionChangedEventArgs args)
    {
        HookSession(PickActiveSession(sender));
        MediaChanged?.Invoke();
    }

    private void HookSession(GlobalSystemMediaTransportControlsSession? nextSession)
    {
        lock (_sessionLock)
        {
            if (ReferenceEquals(_hookedSession, nextSession)) return;
            if (_hookedSession is not null)
            {
                try
                {
                    _hookedSession.MediaPropertiesChanged -= OnSessionPropertiesChanged;
                    _hookedSession.PlaybackInfoChanged -= OnSessionPlaybackChanged;
                    _hookedSession.TimelinePropertiesChanged -= OnSessionTimelineChanged;
                }
                catch
                {
                    // Ignore COM disconnect on closed player
                }
            }

            _hookedSession = nextSession;
            if (_hookedSession is not null)
            {
                try
                {
                    _hookedSession.MediaPropertiesChanged += OnSessionPropertiesChanged;
                    _hookedSession.PlaybackInfoChanged += OnSessionPlaybackChanged;
                    _hookedSession.TimelinePropertiesChanged += OnSessionTimelineChanged;
                }
                catch
                {
                    // Ignore transient attach errors
                }
            }
        }
    }

    private void OnSessionPropertiesChanged(
        GlobalSystemMediaTransportControlsSession sender,
        MediaPropertiesChangedEventArgs args) => MediaChanged?.Invoke();

    private void OnSessionPlaybackChanged(
        GlobalSystemMediaTransportControlsSession sender,
        PlaybackInfoChangedEventArgs args) => MediaChanged?.Invoke();

    private void OnSessionTimelineChanged(
        GlobalSystemMediaTransportControlsSession sender,
        TimelinePropertiesChangedEventArgs args) => MediaChanged?.Invoke();

    private static GlobalSystemMediaTransportControlsSession? PickActiveSession(
        GlobalSystemMediaTransportControlsSessionManager manager)
    {
        var current = manager.GetCurrentSession();
        if (current is not null) return current;

        try
        {
            var sessions = manager.GetSessions();
            if (sessions is null || sessions.Count == 0) return null;

            GlobalSystemMediaTransportControlsSession? fallback = null;
            foreach (var s in sessions)
            {
                var status = s.GetPlaybackInfo()?.PlaybackStatus;
                if (status is GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing
                    or GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing)
                {
                    return s;
                }
                fallback ??= s;
            }
            return fallback;
        }
        catch
        {
            return null;
        }
    }

    private MediaTrackSnapshot? HoldDuringTransitionOrClear(DateTimeOffset nowUtc)
    {
        if (_lastValidTrack is not null &&
            _lastValidTrackUtc != DateTimeOffset.MinValue &&
            (nowUtc - _lastValidTrackUtc).TotalSeconds < TrackTransitionGraceSeconds)
        {
            return _lastValidTrack;
        }

        _cachedTrackKey = string.Empty;
        _cachedCoverDataUrl = null;
        _lastValidTrack = null;
        return null;
    }

    public async Task<MediaTrackSnapshot?> ReadCurrentTrackAsync()
    {
        DateTimeOffset nowUtc = DateTimeOffset.UtcNow;
        try
        {
            var manager = await EnsureManagerAsync();
            if (manager is null)
            {
                return HoldDuringTransitionOrClear(nowUtc);
            }

            var session = PickActiveSession(manager);
            HookSession(session);
            if (session is null)
            {
                return HoldDuringTransitionOrClear(nowUtc);
            }

            var playback = session.GetPlaybackInfo();
            var status = playback?.PlaybackStatus ?? GlobalSystemMediaTransportControlsSessionPlaybackStatus.Closed;
            if (status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing)
            {
                // Player is actively loading the next track: keep previous track seamlessly with zero gap
                return HoldDuringTransitionOrClear(nowUtc);
            }

            var props = await session.TryGetMediaPropertiesAsync();
            if (props is null || (string.IsNullOrWhiteSpace(props.Title) && string.IsNullOrWhiteSpace(props.Artist)))
            {
                return HoldDuringTransitionOrClear(nowUtc);
            }

            string title = props.Title?.Trim() ?? "Unknown Title";
            string artist = props.Artist?.Trim() ?? "Unknown Artist";
            string album = props.AlbumTitle?.Trim() ?? string.Empty;
            string trackKey = $"{artist}::{title}";

            if (trackKey != _cachedTrackKey)
            {
                _cachedTrackKey = trackKey;
                string? nextCover = await ReadThumbnailDataUrlAsync(props.Thumbnail);
                _cachedCoverDataUrl = nextCover;
            }
            else if (_cachedCoverDataUrl is null && props.Thumbnail is not null)
            {
                // Some browsers populate album art 200-500ms after the title arrives
                _cachedCoverDataUrl = await ReadThumbnailDataUrlAsync(props.Thumbnail);
            }

            bool isPlaying = status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
            double rate = playback?.PlaybackRate is double r && r > 0.05 && r <= 4.0 ? r : 1.0;

            var timeline = session.GetTimelineProperties();
            double durationSec = timeline is not null
                ? Math.Max(0.0, timeline.EndTime.TotalSeconds)
                : 0.0;
            double livePosSec = timeline is not null
                ? Math.Max(0.0, timeline.Position.TotalSeconds)
                : 0.0;

            // Windows SMTC freezes timeline.Position at LastUpdatedTime until the next seek/state event.
            // Extrapolate elapsed wall-clock seconds while playing so synced lyrics stay dead-on accurate!
            if (isPlaying && timeline is not null && timeline.LastUpdatedTime != DateTimeOffset.MinValue)
            {
                double elapsedSec = (nowUtc - timeline.LastUpdatedTime).TotalSeconds;
                if (elapsedSec > 0.0 && elapsedSec < 7200.0)
                {
                    livePosSec += elapsedSec * rate;
                }
            }

            if (durationSec > 0.0)
            {
                livePosSec = Math.Clamp(livePosSec, 0.0, durationSec);
            }

            var snap = new MediaTrackSnapshot(
                title: title,
                artist: artist,
                album: album,
                coverUrl: _cachedCoverDataUrl,
                isPlaying: isPlaying,
                positionSec: Math.Round(livePosSec, 2),
                durationSec: Math.Round(durationSec, 2),
                playbackRate: rate,
                positionTimestampMs: nowUtc.ToUnixTimeMilliseconds());

            _lastValidTrack = snap;
            _lastValidTrackUtc = nowUtc;
            return snap;
        }
        catch
        {
            return HoldDuringTransitionOrClear(nowUtc);
        }
    }

    private static async Task<string?> ReadThumbnailDataUrlAsync(IRandomAccessStreamReference? thumbRef)
    {
        if (thumbRef is null) return null;
        try
        {
            using var stream = await thumbRef.OpenReadAsync();
            if (stream.Size == 0 || stream.Size > 4 * 1024 * 1024) return null;
            using var netStream = stream.AsStreamForRead();
            using var ms = new MemoryStream();
            await netStream.CopyToAsync(ms);
            string mime = string.IsNullOrWhiteSpace(stream.ContentType) ? "image/jpeg" : stream.ContentType;
            return $"data:{mime};base64,{Convert.ToBase64String(ms.ToArray())}";
        }
        catch
        {
            return null;
        }
    }

    public async Task TogglePlayPauseAsync()
    {
        try
        {
            var manager = await EnsureManagerAsync();
            var session = manager is not null ? PickActiveSession(manager) : null;
            if (session is not null) await session.TryTogglePlayPauseAsync();
        }
        catch
        {
            // Ignore transient session errors
        }
    }

    public async Task NextAsync()
    {
        try
        {
            var manager = await EnsureManagerAsync();
            var session = manager is not null ? PickActiveSession(manager) : null;
            if (session is not null) await session.TrySkipNextAsync();
        }
        catch
        {
            // Ignore transient session errors
        }
    }

    public async Task PreviousAsync()
    {
        try
        {
            var manager = await EnsureManagerAsync();
            var session = manager is not null ? PickActiveSession(manager) : null;
            if (session is not null) await session.TrySkipPreviousAsync();
        }
        catch
        {
            // Ignore transient session errors
        }
    }
}
