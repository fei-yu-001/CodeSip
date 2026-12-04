using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Windows.Forms;

namespace CodeSip.Desktop
{
    internal static class WindowPlacement
    {
        internal static void Restore(Form window, string path)
        {
            try
            {
                if (!File.Exists(path)) return;
                var fields = File.ReadAllText(path).Split(',');
                if (fields.Length != 5) return;
                var values = new int[5];
                for (int i = 0; i < values.Length; i++)
                    if (!int.TryParse(fields[i], NumberStyles.Integer, CultureInfo.InvariantCulture, out values[i])) return;
                if (values[2] < 640 || values[2] > 16384 || values[3] < 480 || values[3] > 16384) return;
                var saved = new Rectangle(values[0], values[1], values[2], values[3]);
                var area = Screen.FromRectangle(saved).WorkingArea;
                var size = new Size(Math.Min(saved.Width, area.Width), Math.Min(saved.Height, area.Height));
                window.StartPosition = FormStartPosition.Manual;
                window.Bounds = new Rectangle(
                    Math.Max(area.Left, Math.Min(saved.Left, area.Right - size.Width)),
                    Math.Max(area.Top, Math.Min(saved.Top, area.Bottom - size.Height)), size.Width, size.Height);
                if (values[4] == 1) window.WindowState = FormWindowState.Maximized;
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        internal static void Save(Form window, string path)
        {
            var bounds = window.WindowState == FormWindowState.Normal ? window.Bounds : window.RestoreBounds;
            try
            {
                File.WriteAllText(path, string.Join(",", bounds.X, bounds.Y, bounds.Width, bounds.Height,
                    window.WindowState == FormWindowState.Maximized ? 1 : 0));
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
