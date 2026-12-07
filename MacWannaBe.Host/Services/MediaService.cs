using System.IO;
using global::Windows.Media.Control;
using global::Windows.Storage.Streams;

namespace MacWannaBe.Host.Services;

public sealed record MediaTrackSnapshot(
    string title,
    string artist,
    string album,
    string? coverUrl,
    string coverHash,
    bool isPlaying,
    double positionSec,
    double durationSec,
    double playbackRate,
    long positionTimestampMs);

public sealed class MediaService
{
    private const double TrackTransitionGraceSeconds = 3.5;
    private const double CoverRefreshWindowSeconds = 6.0;

    private readonly object _sessionLock = new();
    private readonly SemaphoreSlim _readLock = new(1, 1);
    private GlobalSystemMediaTransportControlsSessionManager? _manager;
    private GlobalSystemMediaTransportControlsSession? _hookedSession;

    private string _cachedTrackKey = string.Empty;
    private string? _cachedCoverDataUrl;
    private string _cachedCoverHash = string.Empty;
    private DateTimeOffset _trackChangedUtc = DateTimeOffset.MinValue;
    private int _propertiesDirty;

    private MediaTrackSnapshot? _lastValidTrack;
    private DateTimeOffset _lastValidTrackUtc = DateTimeOffset.MinValue;

    public event Action? MediaChanged;
    public event Action? MediaMetadataChanged;

    private async Task<GlobalSystemMediaTransportControlsSessionManager?> EnsureManagerAsync()
    {
        if (_manager is not null) return _manager;
        try
        {
            var mgr = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            if (mgr is not null)
            {
                mgr.CurrentSessionChanged += OnCurrentSessionChanged;
                mgr.SessionsChanged += OnSessionsChanged;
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
        Interlocked.Exchange(ref _propertiesDirty, 1);
        HookSession(PickActiveSession(sender));
        MediaMetadataChanged?.Invoke();
        MediaChanged?.Invoke();
    }

    private void OnSessionsChanged(
        GlobalSystemMediaTransportControlsSessionManager sender,
        SessionsChangedEventArgs args)
    {
        Interlocked.Exchange(ref _propertiesDirty, 1);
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
        MediaPropertiesChangedEventArgs args)
    {
        Interlocked.Exchange(ref _propertiesDirty, 1);
        MediaMetadataChanged?.Invoke();
        MediaChanged?.Invoke();
    }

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
        var currentStatus = current?.GetPlaybackInfo()?.PlaybackStatus;
        if (current is not null &&
            currentStatus is GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing
                or GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing)
        {
            return current;
        }

        // Prefer any actively Playing session across tabs/apps before falling back to a paused current session
        try
        {
            var sessions = manager.GetSessions();
            if (sessions is not null && sessions.Count > 0)
            {
                GlobalSystemMediaTransportControlsSession? fallback = current;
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
        }
        catch
        {
            // Fall back cleanly to current session
        }

        return current;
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
        _cachedCoverHash = string.Empty;
        _lastValidTrack = null;
        return null;
    }

    public async Task<MediaTrackSnapshot?> ReadCurrentTrackAsync(bool forceRefreshCover = false)
    {
        await _readLock.WaitAsync();
        try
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
                    // Player is actively loading the next track: keep previous track briefly with zero gap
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
                string trackKey = $"{artist}::{title}::{album}";

                bool isNewTrack = !string.Equals(trackKey, _cachedTrackKey, StringComparison.Ordinal);
                bool dirty = Interlocked.Exchange(ref _propertiesDirty, 0) != 0;
                bool withinCoverRefreshWindow =
                    _trackChangedUtc != DateTimeOffset.MinValue &&
                    (nowUtc - _trackChangedUtc).TotalSeconds < CoverRefreshWindowSeconds;

                if (isNewTrack)
                {
                    _cachedTrackKey = trackKey;
                    _trackChangedUtc = nowUtc;
                }

                // Always re-verify thumbnail hash on track change, SMTC MediaPropertiesChanged,
                // during the 6s post-change window (browsers download artwork asynchronously after title!),
                // or whenever cover is currently empty.
                if (isNewTrack || dirty || forceRefreshCover || withinCoverRefreshWindow || _cachedCoverDataUrl is null)
                {
                    var (nextBytes, nextMime, nextHash) = await ReadThumbnailBytesAndHashAsync(props.Thumbnail);
                    if (nextBytes is null)
                    {
                        if (isNewTrack)
                        {
                            _cachedCoverDataUrl = null;
                            _cachedCoverHash = string.Empty;
                        }
                    }
                    else if (!string.Equals(nextHash, _cachedCoverHash, StringComparison.Ordinal))
                    {
                        _cachedCoverHash = nextHash;
                        _cachedCoverDataUrl = $"data:{nextMime};base64,{Convert.ToBase64String(nextBytes)}";
                    }
                }

                bool isPlaying = status == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                double rate = playback?.PlaybackRate is double r && r > 0.05 && r <= 4.0 ? r : 1.0;

                var timeline = session.GetTimelineProperties();
                double durationSec = timeline is not null
                    ? Math.Max(0.0, (timeline.EndTime - timeline.StartTime).TotalSeconds)
                    : 0.0;
                double livePosSec = timeline is not null
                    ? Math.Max(0.0, (timeline.Position - timeline.StartTime).TotalSeconds)
                    : 0.0;

                // Windows SMTC freezes timeline.Position at LastUpdatedTime until the next seek/state event.
                // Extrapolate elapsed wall-clock seconds while playing so synced lyrics stay dead-on accurate.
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
                    coverHash: _cachedCoverHash,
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
        finally
        {
            _readLock.Release();
        }
    }

    private static async Task<(byte[]? Bytes, string Mime, string Hash)> ReadThumbnailBytesAndHashAsync(
        IRandomAccessStreamReference? thumbRef)
    {
        if (thumbRef is null) return (null, string.Empty, string.Empty);
        try
        {
            using var stream = await thumbRef.OpenReadAsync();
            if (stream.Size == 0 || stream.Size > 4 * 1024 * 1024) return (null, string.Empty, string.Empty);
            using var netStream = stream.AsStreamForRead();
            using var ms = new MemoryStream((int)Math.Min(stream.Size, 512 * 1024));
            await netStream.CopyToAsync(ms);
            byte[] bytes = ms.ToArray();
            string mime = string.IsNullOrWhiteSpace(stream.ContentType) ? "image/jpeg" : stream.ContentType;
            string hash = ComputeFnv1aHex(bytes);
            return (bytes, mime, hash);
        }
        catch
        {
            return (null, string.Empty, string.Empty);
        }
    }

    private static string ComputeFnv1aHex(byte[] data)
    {
        ulong hash = 14695981039346656037UL;
        for (int i = 0; i < data.Length; i++)
        {
            hash ^= data[i];
            hash *= 1099511628211UL;
        }
        return $"{data.Length}:{hash:x16}";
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
            Interlocked.Exchange(ref _propertiesDirty, 1);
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
            Interlocked.Exchange(ref _propertiesDirty, 1);
            var manager = await EnsureManagerAsync();
            var session = manager is not null ? PickActiveSession(manager) : null;
            if (session is not null) await session.TrySkipPreviousAsync();
        }
        catch
        {
            // Ignore transient session errors
        }
    }

    public async Task SeekAsync(double positionSec)
    {
        try
        {
            var manager = await EnsureManagerAsync();
            var session = manager is not null ? PickActiveSession(manager) : null;
            if (session is null) return;

            var timeline = session.GetTimelineProperties();
            long startTicks = timeline?.StartTime.Ticks ?? 0L;
            long endTicks = timeline?.EndTime.Ticks ?? 0L;

            long offsetTicks = TimeSpan.FromSeconds(Math.Max(0.0, positionSec)).Ticks;
            long targetTicks = startTicks > 0 ? startTicks + offsetTicks : offsetTicks;
            if (endTicks > startTicks)
            {
                targetTicks = Math.Clamp(targetTicks, startTicks, endTicks);
            }

            await session.TryChangePlaybackPositionAsync(targetTicks);
        }
        catch
        {
            // Ignore players that reject remote seek requests
        }
    }
}
