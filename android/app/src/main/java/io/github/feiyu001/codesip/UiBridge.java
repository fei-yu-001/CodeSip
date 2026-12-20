package io.github.feiyu001.codesip;

import android.app.Activity;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

final class UiBridge {
  private final Activity activity;
  private final WebView webView;
  private final PageState page;

  UiBridge(Activity activity, WebView webView, PageState page) {
    this.activity = activity;
    this.webView = webView;
    this.page = page;
  }

  @JavascriptInterface
  public void setTheme(String theme) {
    if (!page.trustedApp()) return;
    final int color;
    final boolean light;
    if ("warm-slate".equals(theme)) {
      color = 0xFF141518;
      light = false;
    } else if ("sepia-parchment".equals(theme)) {
      color = 0xFFEFE6D5;
      light = true;
    } else {
      color = 0xFFF8F6F0;
      light = true;
    }
    activity.runOnUiThread(() -> applyBars(color, light));
  }

  @SuppressWarnings("deprecation")
  private void applyBars(int color, boolean light) {
    if (activity.isFinishing() || activity.isDestroyed()) return;
    webView.setBackgroundColor(color);
    Window window = activity.getWindow();
    if (window == null) return;
    window.setStatusBarColor(color);
    window.setNavigationBarColor(color);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      WindowInsetsController controller = window.getInsetsController();
      if (controller != null) {
        int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
        controller.setSystemBarsAppearance(light ? mask : 0, mask);
      }
      return;
    }
    View decor = window.getDecorView();
    if (decor == null) return;
    int flags = decor.getSystemUiVisibility();
    if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
    else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
      else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
    }
    decor.setSystemUiVisibility(flags);
  }
}
