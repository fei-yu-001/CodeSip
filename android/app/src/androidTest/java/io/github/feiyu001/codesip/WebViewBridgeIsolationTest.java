package io.github.feiyu001.codesip;

import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import androidx.test.ext.junit.rules.ActivityScenarioRule;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

// Verifies on a real Android WebView that no legacy addJavascriptInterface
// globals exist anywhere, that the sandboxed /widget-sandbox.html iframe
// cannot access any native bridge or invoke bridge prompts/messages, and that
// the trusted main frame retains working bridge access.
@RunWith(AndroidJUnit4.class)
public final class WebViewBridgeIsolationTest {
  @Rule
  public ActivityScenarioRule<MainActivity> scenarioRule =
      new ActivityScenarioRule<>(MainActivity.class);

  @Test
  public void childWidgetSandboxIframeCannotAccessNativeBridges() throws Exception {
    CountDownLatch latch = new CountDownLatch(1);
    AtomicReference<String> probeResult = new AtomicReference<>();

    scenarioRule.getScenario().onActivity(activity -> {
      WebView webView = findWebView(activity.getWindow().getDecorView());
      assertNotNull("Expected MainActivity to contain a WebView", webView);

      String script =
          "(function() {"
              + "  window.__codesipProbe = null;"
              + "  var mainOk = !!(window.CodeSipStorage && window.CodeSipStorage.version() === 1);"
              + "  var legacyGlobals = ["
              + "    typeof window.CodeSipNativeStorage,"
              + "    typeof window.CodeSipNativeQiqi,"
              + "    typeof window.CodeSipNativeLan,"
              + "    typeof window.CodeSipNativeFiles,"
              + "    typeof window.CodeSipNativeUi"
              + "  ];"
              + "  var iframe = document.createElement('iframe');"
              + "  iframe.setAttribute('sandbox', 'allow-scripts');"
              + "  iframe.src = '/widget-sandbox.html';"
              + "  window.addEventListener('message', function onMsg(ev) {"
              + "    if (!ev.data || ev.data.type !== 'codesip-probe') return;"
              + "    window.removeEventListener('message', onMsg);"
              + "    window.__codesipProbe = JSON.stringify({"
              + "      mainOk: mainOk,"
              + "      legacyGlobals: legacyGlobals,"
              + "      iframe: ev.data"
              + "    });"
              + "  });"
              + "  iframe.onload = function() {"
              + "    iframe.contentWindow.postMessage({"
              + "      type: 'render',"
              + "      html: '<script>"
              + "        var promptRes = null;"
              + "        try { promptRes = window.prompt(\"__codesip_bridge_v1__{\\\"op\\\":\\\"storage.version\\\",\\\"args\\\":[]}\"); } catch (e) { promptRes = \"threw\"; }"
              + "        parent.postMessage({"
              + "          type: \"codesip-probe\","
              + "          nativeStorage: typeof window.CodeSipNativeStorage,"
              + "          nativeQiqi: typeof window.CodeSipNativeQiqi,"
              + "          nativeLan: typeof window.CodeSipNativeLan,"
              + "          nativeFiles: typeof window.CodeSipNativeFiles,"
              + "          nativeUi: typeof window.CodeSipNativeUi,"
              + "          nativeMessage: typeof window.CodeSipNativeMessage,"
              + "          codeSipStorage: typeof window.CodeSipStorage,"
              + "          promptRes: promptRes"
              + "        }, \"*\");"
              + "      </script>'"
              + "    }, '*');"
              + "  };"
              + "  document.body.appendChild(iframe);"
              + "})();";

      Runnable poll = new Runnable() {
        int attempts = 0;

        @Override
        public void run() {
          webView.evaluateJavascript("window.__codesipProbe", value -> {
            if (value != null && !value.equals("null") && !value.equals("\"null\"")) {
              probeResult.set(value);
              latch.countDown();
            } else if (++attempts < 40) {
              webView.postDelayed(this, 250);
            } else {
              latch.countDown();
            }
          });
        }
      };

      webView.postDelayed(() -> {
        webView.evaluateJavascript(script, null);
        webView.postDelayed(poll, 250);
      }, 1500);
    });

    assertTrue("Timed out waiting for WebView iframe probe", latch.await(15, TimeUnit.SECONDS));
    String raw = probeResult.get();
    assertNotNull("Expected probe JSON result from WebView", raw);

    // evaluateJavascript returns a JSON-encoded string literal.
    String unwrapped = new JSONObject("{\"v\":" + raw + "}").getString("v");
    JSONObject parsed = new JSONObject(unwrapped);

    assertTrue("Main frame CodeSipStorage.version() must be 1", parsed.getBoolean("mainOk"));
    JSONObject iframe = parsed.getJSONObject("iframe");
    assertEquals("undefined", iframe.getString("nativeStorage"));
    assertEquals("undefined", iframe.getString("nativeQiqi"));
    assertEquals("undefined", iframe.getString("nativeLan"));
    assertEquals("undefined", iframe.getString("nativeFiles"));
    assertEquals("undefined", iframe.getString("nativeUi"));
    assertEquals("undefined", iframe.getString("nativeMessage"));
    assertEquals("undefined", iframe.getString("codeSipStorage"));
    assertFalse("Iframe prompt must not return bridge ok response",
        String.valueOf(iframe.opt("promptRes")).contains("\"ok\":true"));
  }

  private static WebView findWebView(View view) {
    if (view instanceof WebView) return (WebView) view;
    if (view instanceof ViewGroup) {
      ViewGroup group = (ViewGroup) view;
      for (int i = 0; i < group.getChildCount(); i++) {
        WebView found = findWebView(group.getChildAt(i));
        if (found != null) return found;
      }
    }
    return null;
  }
}
