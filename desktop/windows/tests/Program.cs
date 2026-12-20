using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using System.Threading.Tasks;
using CodeSip.Desktop;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length == 2 && args[0] == "browser") {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var window = new MainWindow(Path.GetFullPath(args[1]), navigateOnStart: false)) {
                window.WebViewReady += (_, __) => {
                    window.Core!.NavigationStarting += (_, e) => Console.WriteLine("NAV-START " + e.NavigationId + " " + e.Cancel + " " + e.Uri);
                    window.Core.DownloadStarting += (_, e) => Console.WriteLine("DOWNLOAD " + e.Cancel + " " + e.DownloadOperation.Uri);
                    window.Core.NavigationCompleted += (_, e) => Console.WriteLine("NAV-DONE " + e.NavigationId + " " + e.IsSuccess + " " + e.WebErrorStatus + " " + window.IsShowingError);
                    // Test-only stdin controls never enter the shipping executable.
                    Task.Run(async () => {
                        string? line;
                        while ((line = await Console.In.ReadLineAsync()) != null) {
                            var command = line;
                            window.BeginInvoke(new Action(async () => {
                                if (command == "minimize") {
                                    window.WindowState = FormWindowState.Minimized;
                                    var timer = new System.Windows.Forms.Timer { Interval = 1000 };
                                    timer.Tick += (___, ____) => {
                                        timer.Stop(); timer.Dispose(); window.WindowState = FormWindowState.Normal;
                                        Console.WriteLine("RESTORED"); Console.Out.Flush();
                                    };
                                    timer.Start();
                                } else if (command == "retry") {
                                    await window.RetryAsync();
                                } else if (command == "status") {
                                    Console.WriteLine("STATUS " + window.IsShowingError);
                                    Console.Out.Flush();
                                } else if (command == "close") {
                                    window.Close();
                                }
                            }));
                        }
                    });
                    Console.WriteLine("READY " + window.Core!.Settings.IsWebMessageEnabled + " " +
                        window.Core.Settings.AreHostObjectsAllowed + " " + window.Core.Settings.AreDevToolsEnabled);
                    Console.Out.Flush();
                };
                Application.Run(window);
            }
            return 0;
        }
        var count = 0;
        void Check(bool value, string label) { if (!value) throw new Exception(label); count++; }
        foreach (var url in new[] {
            "https://codesip-local.invalid/", "https://codesip-local.invalid:443/learning?a=1#read",
            "https://CODESIP-LOCAL.INVALID/index.html#notes",
        }) Check(NavigationPolicy.IsApplicationUrl(url), "Trusted application URL rejected");
        foreach (var url in new string?[] {
            null, "", " ", "/relative", "http://codesip-local.invalid/", "https://codesip-local.invalid:444/",
            "https://codesip-local.invalid.evil.test/", "https://evil.test/codesip-local.invalid/",
            "https://codesip-local.invalid@evil.test/", "https://evil@codesip-local.invalid/",
            "https://codesip-local.invalid./", "javascript:alert(1)", "file:///C:/Windows/win.ini",
            "data:text/html,hi", "about:blank", "ms-settings:", "https://codesip-local.invalid/\nsecret",
            "https://codesip-local.invalid\\@evil.test/", "blob:https://codesip-local.invalid/id",
            "https://codesip.ddyu.online/",
        }) Check(!NavigationPolicy.IsApplicationUrl(url), "Untrusted application URL accepted");
        Check(NavigationPolicy.IsExternalWebUrl("https://example.org/docs"), "HTTPS external link rejected");
        Check(NavigationPolicy.IsExternalWebUrl("http://example.org/docs"), "HTTP external link rejected");
        foreach (var url in new[] { NavigationPolicy.HomeUrl, "javascript:alert(1)", "file:///x", "ms-settings:",
            "https://user:password@example.org/", "cmd.exe", "https://example.org/\r\n" })
            Check(!NavigationPolicy.IsExternalWebUrl(url), "Unsafe external link accepted");
        Check(NavigationPolicy.IsApplicationDownload("blob:https://codesip-local.invalid/123"), "Blob download rejected");
        Check(NavigationPolicy.IsApplicationDownload("https://codesip-local.invalid/api/file"), "Project download rejected");
        foreach (var url in new[] { "blob:https://example.org/id", "blob:null/id", "file:///x", "data:text/plain,x" })
            Check(!NavigationPolicy.IsApplicationDownload(url), "Foreign download accepted");
        var temp = Path.Combine(Path.GetTempPath(), "codesip-desktop-placement-" + Guid.NewGuid().ToString("N"));
        try {
            using (var form = new Form { Bounds = new Rectangle(40, 50, 900, 600) }) {
                WindowPlacement.Save(form, temp);
                form.Bounds = new Rectangle(0, 0, 700, 500);
                WindowPlacement.Restore(form, temp);
                Check(form.Width == 900 && form.Height == 600, "Window size not restored");
                File.WriteAllText(temp, "90000,90000,1000,700,0");
                WindowPlacement.Restore(form, temp);
                Check(Screen.FromRectangle(form.Bounds).WorkingArea.IntersectsWith(form.Bounds), "Window lost off screen");
                File.WriteAllText(temp, "malformed,settings");
                WindowPlacement.Restore(form, temp);
                Check(form.Width == 1000, "Malformed settings changed window");
            }
        } finally { if (File.Exists(temp)) File.Delete(temp); }
        Console.WriteLine("PASS " + count + " desktop policy and window checks");
        return 0;
    }
}
