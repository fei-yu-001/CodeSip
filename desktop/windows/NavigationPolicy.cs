using System;

namespace CodeSip.Desktop
{
    internal static class NavigationPolicy
    {
        internal const string HomeUrl = "https://codesip-local.invalid/index.html";
        internal const string RuntimeHelpUrl = "https://developer.microsoft.com/microsoft-edge/webview2/";

        private static bool TryWebUrl(string? value, out Uri uri)
        {
            uri = null!;
            if (string.IsNullOrWhiteSpace(value) || value!.IndexOf('\\') >= 0) return false;
            foreach (char c in value) if (char.IsControl(c)) return false;
            if (!Uri.TryCreate(value, UriKind.Absolute, out var parsed) ||
                (parsed.Scheme != Uri.UriSchemeHttps && parsed.Scheme != Uri.UriSchemeHttp) ||
                string.IsNullOrEmpty(parsed.Host) || !string.IsNullOrEmpty(parsed.UserInfo)) return false;
            uri = parsed;
            return true;
        }

        internal static bool IsApplicationUrl(string? value) =>
            TryWebUrl(value, out var uri) && uri.Scheme == Uri.UriSchemeHttps && uri.Port == 443 &&
            string.Equals(uri.IdnHost, "codesip-local.invalid", StringComparison.OrdinalIgnoreCase);

        internal static bool IsExternalWebUrl(string? value) =>
            TryWebUrl(value, out _) && !IsApplicationUrl(value);

        internal static bool IsApplicationDownload(string? value) =>
            IsApplicationUrl(value) || (value != null && value.StartsWith("blob:", StringComparison.Ordinal) &&
                IsApplicationUrl(value.Substring(5)));
    }
}
