package local.agent.control;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String HOST = "agent.local";

    private WebView web;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            // Links open in the phone's browser, not inside the app.
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if ("http".equals(url.getScheme()) || "https".equals(url.getScheme())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, url));
                    } catch (ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!HOST.equals(request.getUrl().getHost())) return null;
                try {
                    return new WebResourceResponse("text/html", "UTF-8", getAssets().open("radar.html"));
                } catch (IOException e) {
                    return null;
                }
            }
        });
        web.addJavascriptInterface(new Bridge(), "Native");
        setContentView(web);
        web.loadUrl("https://" + HOST + "/");
    }

    private void done(int id, int status, String body) {
        String js = "window.__done(" + id + "," + status + "," + JSONObject.quote(body) + ")";
        runOnUiThread(() -> web.evaluateJavascript(js, null));
    }

    // Only the bundled page can reach this: all other navigation leaves the app.
    private class Bridge {
        @JavascriptInterface
        public void remind(boolean on) {
            Reminder.schedule(MainActivity.this, on);
            if (on) runOnUiThread(() -> Reminder.channel(MainActivity.this));
        }

        @JavascriptInterface
        public void check(int id, String url) {
            new Thread(() -> {
                int status = 0;
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(10000);
                    c.setReadTimeout(10000);
                    status = c.getResponseCode();
                    c.disconnect();
                } catch (Exception ignored) { }
                done(id, status, "");
            }).start();
        }

        @JavascriptInterface
        public void ask(int id, String url, String key, String body) {
            new Thread(() -> {
                try {
                    // The key only ever leaves the phone over TLS.
                    if (!url.startsWith("https://")) throw new IOException("API address must start with https://");
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(30000);
                    c.setReadTimeout(120000);
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    c.setRequestProperty("Authorization", "Bearer " + key);
                    try (OutputStream out = c.getOutputStream()) {
                        out.write(body.getBytes("UTF-8"));
                    }
                    int status = c.getResponseCode();
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    try (InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream()) {
                        byte[] buffer = new byte[8192];
                        for (int n; in != null && (n = in.read(buffer)) != -1; ) bytes.write(buffer, 0, n);
                    }
                    done(id, status, new String(bytes.toByteArray(), "UTF-8"));
                } catch (Exception e) {
                    done(id, 0, e.getClass().getSimpleName() + ": " + e.getMessage());
                }
            }).start();
        }
    }
}
