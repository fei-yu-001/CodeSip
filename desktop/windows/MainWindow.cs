using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace CodeSip.Desktop
{
    internal sealed class MainWindow : Form
    {
        private readonly string profileDirectory;
        private readonly bool navigateOnStart;
        private WebView2 browser;
        private readonly Panel status;
        private readonly Label message;
        private readonly ProgressBar progress;
        private readonly Button retry;
        private readonly Button runtimeHelp;
        private readonly FlowLayoutPanel actions;
        private readonly TableLayoutPanel card;
        private bool initializing;
        private bool closing;
        private bool coreConfigured;
        private bool missingRuntime;
        private bool processFailed;
        private ulong currentNavigation;
        private readonly System.Windows.Forms.Timer connectionTimeout = new System.Windows.Forms.Timer { Interval = 30000 };

        // The test harness uses its own empty profile, with navigation started by the test.
        // The shipped entry point always supplies the fixed production origin and profile.
        internal MainWindow(string profileDirectory, bool navigateOnStart = true)
        {
            this.profileDirectory = profileDirectory;
            this.navigateOnStart = navigateOnStart;
            Text = "CodeSip";
            BackColor = Color.FromArgb(246, 245, 240);
            Font = new Font("Microsoft YaHei UI", 10F);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(1280, 840);
            MinimumSize = new Size(720, 540);
            StartPosition = FormStartPosition.CenterScreen;
            using (var icon = typeof(MainWindow).Assembly.GetManifestResourceStream("CodeSip.Desktop.Icon"))
                if (icon != null) Icon = new Icon(icon);

            browser = CreateBrowser();
            Controls.Add(browser);
            status = new Panel { Dock = DockStyle.Fill, BackColor = BackColor };
            Controls.Add(status);
            card = new TableLayoutPanel {
                ColumnCount = 1, RowCount = 5, Size = new Size(480, 300), BackColor = BackColor,
                Padding = new Padding(24),
            };
            card.RowStyles.Add(new RowStyle(SizeType.Absolute, 76));
            card.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
            card.RowStyles.Add(new RowStyle(SizeType.Absolute, 62));
            card.RowStyles.Add(new RowStyle(SizeType.Absolute, 16));
            card.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            var logo = new PictureBox {
                Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Size = new Size(64, 64), Anchor = AnchorStyles.None,
            };
            card.Controls.Add(logo, 0, 0);
            card.Controls.Add(new Label {
                Text = "CodeSip", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
                ForeColor = Color.FromArgb(23, 78, 69), Font = new Font(Font.FontFamily, 23F, FontStyle.Bold),
            }, 0, 1);
            message = new Label {
                Text = "正在打开阅读空间…", Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
                ForeColor = Color.FromArgb(88, 99, 93), AccessibleName = "启动状态",
            };
            card.Controls.Add(message, 0, 2);
            progress = new ProgressBar { Dock = DockStyle.Top, Height = 4, Style = ProgressBarStyle.Marquee, MarqueeAnimationSpeed = 30 };
            card.Controls.Add(progress, 0, 3);
            actions = new FlowLayoutPanel { AutoSize = true, Anchor = AnchorStyles.None, WrapContents = false };
            retry = MakeButton("重新连接");
            retry.Click += async (_, __) => await RetryAsync();
            runtimeHelp = MakeButton("安装运行组件");
            runtimeHelp.Click += (_, __) => OpenExternal(NavigationPolicy.RuntimeHelpUrl);
            actions.Controls.Add(retry);
            actions.Controls.Add(runtimeHelp);
            card.Controls.Add(actions, 0, 4);
            status.Controls.Add(card);
            status.Resize += (_, __) => CenterCard();
            CenterCard();
            connectionTimeout.Tick += (_, __) => {
                connectionTimeout.Stop();
                if (closing) return;
                if (coreConfigured) {
                    try { browser.CoreWebView2.Stop(); } catch (InvalidOperationException) { }
                }
                ShowStatus("连接时间较长，请检查网络后重新连接。", false);
            };
            ShowStatus("正在打开阅读空间…", true);
            WindowPlacement.Restore(this, Path.Combine(profileDirectory, "window.txt"));
            Shown += async (_, __) => await InitializeAsync();
            Resize += async (_, __) => await UpdateSuspensionAsync();
            FormClosing += (_, __) => {
                closing = true;
                WindowPlacement.Save(this, Path.Combine(profileDirectory, "window.txt"));
            };
            FormClosed += (_, __) => { connectionTimeout.Dispose(); browser.Dispose(); };
        }

        internal CoreWebView2? Core => coreConfigured ? browser.CoreWebView2 : null;
        internal event EventHandler? WebViewReady;
        internal bool IsShowingError => status.Visible && retry.Visible;

        private WebView2 CreateBrowser() => new WebView2 {
            Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor, AllowExternalDrop = false,
        };

        private Button MakeButton(string text) => new Button {
            Text = text, AutoSize = true, MinimumSize = new Size(110, 36), FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(23, 78, 69), ForeColor = Color.White, Cursor = Cursors.Hand,
            Margin = new Padding(6),
        };

        private void CenterCard()
        {
            card.Location = new Point(Math.Max(0, (status.ClientSize.Width - card.Width) / 2),
                Math.Max(0, (status.ClientSize.Height - card.Height) / 2));
        }

        private void ShowStatus(string text, bool loading)
        {
            if (closing) return;
            connectionTimeout.Stop();
            if (loading) connectionTimeout.Start();
            message.Text = text;
            progress.Visible = loading;
            retry.Visible = !loading;
            runtimeHelp.Visible = !loading && missingRuntime;
            status.Visible = true;
            status.BringToFront();
        }

        private async Task InitializeAsync()
        {
            if (initializing || closing) return;
            initializing = true;
            missingRuntime = false;
            ShowStatus("正在打开阅读空间…", true);
            try
            {
                Directory.CreateDirectory(profileDirectory);
                var environment = await CoreWebView2Environment.CreateAsync(null,
                    Path.Combine(profileDirectory, "WebView2"));
                if (closing) return;
                await browser.EnsureCoreWebView2Async(environment);
                if (closing) return;
                ConfigureCore();
                WebViewReady?.Invoke(this, EventArgs.Empty);
                if (navigateOnStart) browser.CoreWebView2.Navigate(NavigationPolicy.HomeUrl);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                missingRuntime = true;
                ShowStatus("需要安装 Microsoft Edge WebView2 运行组件。", false);
            }
            catch (Exception)
            {
                // Do not expose request URLs, user data or exception bodies on screen/in logs.
                ShowStatus("暂时无法打开阅读器，请关闭后重试。", false);
            }
            finally { initializing = false; }
        }

        private void ConfigureCore()
        {
            if (coreConfigured) return;
            var core = browser.CoreWebView2;
            var assets = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "www");
            if (Directory.Exists(assets))
                core.SetVirtualHostNameToFolderMapping("codesip-local.invalid", assets,
                    CoreWebView2HostResourceAccessKind.Allow);
            var settings = core.Settings;
            settings.AreHostObjectsAllowed = false;
            settings.IsWebMessageEnabled = false;
            settings.AreDevToolsEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsBuiltInErrorPageEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            // Keep text selection, clipboard, ordinary file pickers, zoom and media controls.
            core.NavigationStarting += (_, e) => {
                if (NavigationPolicy.IsApplicationUrl(e.Uri)) {
                    currentNavigation = e.NavigationId;
                    ShowStatus("正在打开阅读空间…", true);
                    return;
                }
                e.Cancel = true;
                if (e.IsRedirected && e.NavigationId == currentNavigation)
                    ShowStatus("页面跳转到了其他站点，请重新连接。", false);
                if (e.IsUserInitiated && !e.IsRedirected && NavigationPolicy.IsApplicationUrl(core.Source))
                    OpenExternal(e.Uri);
            };
            core.FrameNavigationStarting += (_, e) => e.Cancel = !NavigationPolicy.IsApplicationUrl(e.Uri);
            core.NewWindowRequested += (_, e) => {
                e.Handled = true;
                if (!e.IsUserInitiated || !NavigationPolicy.IsApplicationUrl(core.Source)) return;
                if (NavigationPolicy.IsApplicationUrl(e.Uri)) core.Navigate(e.Uri);
                else OpenExternal(e.Uri);
            };
            core.NavigationCompleted += (_, e) => {
                if (closing || e.NavigationId != currentNavigation) return;
                connectionTimeout.Stop();
                if (e.IsSuccess && e.HttpStatusCode < 400) {
                    status.Visible = false;
                    browser.Focus();
                } else if (e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled) {
                    ShowStatus("连接暂时不可用，请检查网络后重新连接。", false);
                }
            };
            core.PermissionRequested += (_, e) => {
                e.State = CoreWebView2PermissionState.Deny;
                e.Handled = true;
            };
            core.ServerCertificateErrorDetected += (_, e) => e.Action = CoreWebView2ServerCertificateErrorAction.Cancel;
            core.LaunchingExternalUriScheme += (_, e) => e.Cancel = true;
            core.DownloadStarting += OnDownloadStarting;
            core.ProcessFailed += (_, e) => {
                // Recover only when the user asks; never loop on a crashing renderer.
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive) {
                    processFailed = true;
                    ShowStatus("阅读器已暂停，请重新连接。", false);
                }
            };
            coreConfigured = true;
        }

        internal async Task RetryAsync()
        {
            if (closing) return;
            if (initializing) return;
            if (processFailed || !coreConfigured) {
                coreConfigured = false;
                processFailed = false;
                browser.Dispose();
                browser = CreateBrowser();
                Controls.Add(browser);
                status.BringToFront();
                await InitializeAsync();
                return;
            }
            ShowStatus("正在重新连接…", true);
            browser.CoreWebView2.Navigate(NavigationPolicy.HomeUrl);
        }

        private void OpenExternal(string url)
        {
            if (!NavigationPolicy.IsExternalWebUrl(url)) return;
            // ShellExecute receives a validated HTTP(S) URL as a single filename, never a command.
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (Exception) {
                MessageBox.Show(this, "无法打开浏览器，请稍后重试。", "CodeSip", MessageBoxButtons.OK, MessageBoxIcon.Information);
            }
        }

        private void OnDownloadStarting(object? sender, CoreWebView2DownloadStartingEventArgs e)
        {
            e.Handled = true;
            e.Cancel = true;
            if (closing || !NavigationPolicy.IsApplicationUrl(browser.CoreWebView2.Source) ||
                !NavigationPolicy.IsApplicationDownload(e.DownloadOperation.Uri)) return;
            var deferral = e.GetDeferral();
            BeginInvoke(new Action(() => {
                try {
                    if (closing) return;
                    var name = Path.GetFileName(e.ResultFilePath);
                    using (var save = new SaveFileDialog { FileName = name, Title = "保存 CodeSip 文件", OverwritePrompt = true }) {
                        if (save.ShowDialog(this) != DialogResult.OK) return;
                        e.ResultFilePath = save.FileName;
                        e.Cancel = false;
                    }
                } finally { deferral.Complete(); }
            }));
        }

        private async Task UpdateSuspensionAsync()
        {
            if (!coreConfigured || closing) return;
            try {
                if (WindowState == FormWindowState.Minimized) {
                    browser.Visible = false;
                    await browser.CoreWebView2.TrySuspendAsync();
                    // Minimize/restore may race with the asynchronous suspension request.
                    if (!closing && WindowState != FormWindowState.Minimized) {
                        browser.CoreWebView2.Resume();
                        browser.Visible = true;
                    }
                } else {
                    browser.CoreWebView2.Resume();
                    browser.Visible = true;
                }
            } catch (Exception) { /* The view may already be closing or recovering. */ }
        }
    }
}
