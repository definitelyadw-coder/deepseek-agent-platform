package local.agent.control;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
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
        web.setWebChromeClient(new WebChromeClient()); // enables alert()
        web.setWebViewClient(new WebViewClient() {
            // Never leave the bundled page: it has access to the native bridge.
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!HOST.equals(request.getUrl().getHost())) return null;
                return asset(request.getUrl().getPath());
            }
        });
        web.addJavascriptInterface(new Bridge(), "Native");
        setContentView(web);
        web.loadUrl("https://" + HOST + "/");
    }

    private WebResourceResponse asset(String path) {
        try {
            if ("/".equals(path)) {
                String html = new String(read(getAssets().open("static/index.html")), "UTF-8")
                    .replace("<script src=\"/static/app.js\">",
                             "<script src=\"/local.js\"></script><script src=\"/static/app.js\">");
                return response("text/html", html.getBytes("UTF-8"));
            }
            String type = path.endsWith(".css") ? "text/css" : "application/javascript";
            return response(type, read(getAssets().open(path.substring(1))));
        } catch (IOException e) {
            return response("text/plain", new byte[0]);
        }
    }

    private static WebResourceResponse response(String type, byte[] body) {
        return new WebResourceResponse(type, "UTF-8", new ByteArrayInputStream(body));
    }

    private static byte[] read(InputStream in) throws IOException {
        if (in == null) return new byte[0];
        try (InputStream input = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int n; (n = input.read(buffer)) != -1; ) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    private class Bridge {
        @JavascriptInterface
        public void post(int id, String url, String key, String body) {
            new Thread(() -> {
                int status = 0;
                String text;
                try {
                    if (!url.startsWith("https://")) throw new IOException("HTTPS required");
                    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(30000);
                    c.setReadTimeout(90000);
                    c.setRequestMethod("POST");
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    c.setRequestProperty("Authorization", "Bearer " + key);
                    try (OutputStream out = c.getOutputStream()) {
                        out.write(body.getBytes("UTF-8"));
                    }
                    status = c.getResponseCode();
                    text = new String(read(status >= 400 ? c.getErrorStream() : c.getInputStream()), "UTF-8");
                } catch (Exception e) {
                    status = 0;
                    text = e.getClass().getSimpleName() + ": " + e.getMessage();
                }
                String js = "window.__nativeDone(" + id + "," + status + "," + JSONObject.quote(text) + ")";
                runOnUiThread(() -> web.evaluateJavascript(js, null));
            }).start();
        }
    }
}
