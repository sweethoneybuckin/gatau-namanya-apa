using System.IO;
using System.Text.Json;
using System.Windows;
using Microsoft.Web.WebView2.Core;

namespace MacWannaBe.Host.Windows;

public partial class SettingsWindow : Window
{
    private readonly Action<string, JsonElement?> _onCommand;

    public SettingsWindow(Action<string, JsonElement?> onCommand)
    {
        InitializeComponent();
        _onCommand = onCommand;
        Loaded += OnLoaded;
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            var env = await OverlayWindow.GetSharedEnvironmentAsync();
            await WebView.EnsureCoreWebView2Async(env);
            WebView.DefaultBackgroundColor = System.Drawing.Color.FromArgb(255, 14, 14, 18);

            WebView.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            WebView.CoreWebView2.Settings.IsStatusBarEnabled = false;
            WebView.CoreWebView2.WebMessageReceived += (_, args) =>
            {
                try
                {
                    using var doc = JsonDocument.Parse(args.WebMessageAsJson);
                    if (doc.RootElement.TryGetProperty("type", out var typeProp))
                    {
                        string? cmdType = typeProp.GetString();
                        JsonElement? payload = doc.RootElement.TryGetProperty("payload", out var p) ? p.Clone() : null;
                        if (!string.IsNullOrEmpty(cmdType))
                        {
                            Dispatcher.BeginInvoke(() => _onCommand(cmdType, payload));
                        }
                    }
                }
                catch
                {
                    // Ignore malformed messages
                }
            };

            string? resolvedIndex = OverlayWindow.ResolveUiIndexPath();
            if (resolvedIndex is not null)
            {
                WebView.CoreWebView2.SetVirtualHostNameToFolderMapping(
                    "app.macwannabe.local",
                    Path.GetDirectoryName(resolvedIndex)!,
                    CoreWebView2HostResourceAccessKind.Allow);
                WebView.Source = new Uri("https://app.macwannabe.local/index.html?mode=settings");
            }
            else
            {
                WebView.Source = new Uri("http://localhost:5173/?mode=settings");
            }
        }
        catch
        {
            // Prevent startup crash if WebView2 runtime is busy
        }
    }

    public void SendMessage(string type, object? payload = null)
    {
        if (WebView.CoreWebView2 is null) return;
        try
        {
            string json = JsonSerializer.Serialize(new { type, payload });
            WebView.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch
        {
            // Window may be closing
        }
    }
}
