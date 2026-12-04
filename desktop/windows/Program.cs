using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.VisualBasic.ApplicationServices;

namespace CodeSip.Desktop
{
    internal static class Program
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string appId);

        [STAThread]
        private static void Main()
        {
            SetCurrentProcessExplicitAppUserModelID("CodeSip.Desktop");
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            // Do not interpret URLs, paths or commands supplied on the command line.
            new DesktopApplication().Run(Array.Empty<string>());
        }
    }

    internal sealed class DesktopApplication : WindowsFormsApplicationBase
    {
        internal DesktopApplication()
        {
            IsSingleInstance = true;
            EnableVisualStyles = true;
            SaveMySettingsOnExit = false;
            ShutdownStyle = ShutdownMode.AfterMainFormCloses;
        }

        protected override void OnCreateMainForm()
        {
            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "CodeSip", "Desktop");
            MainForm = new MainWindow(profile);
        }

        protected override void OnStartupNextInstance(StartupNextInstanceEventArgs e)
        {
            base.OnStartupNextInstance(e);
            e.BringToForeground = true;
            if (MainForm.WindowState == FormWindowState.Minimized)
                MainForm.WindowState = FormWindowState.Normal;
            MainForm.Show();
            MainForm.Activate();
        }
    }
}
