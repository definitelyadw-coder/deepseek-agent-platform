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
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String HOST = "agent.local";
    private WebView web;
    private SiteBrowser site;
    private boolean destroyed;
    private volatile boolean foreground;
    private final ConcurrentHashMap<Integer, HttpURLConnection> requests = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, Thread> mailJobs = new ConcurrentHashMap<>();

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            private boolean external(Uri url) {
                if ("http".equals(url.getScheme()) || "https".equals(url.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url)); }
                    catch (ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return external(request.getUrl());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, String url) { return external(Uri.parse(url)); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!HOST.equals(uri.getHost())) return null;
                String path = uri.getPath();
                String asset = "/".equals(path) || "/radar.html".equals(path) ? "radar.html" :
                    "/registration.js".equals(path) ? "registration.js" : null;
                if (asset != null && "https".equals(uri.getScheme())) {
                    try {
                        return new WebResourceResponse(asset.endsWith(".js") ? "application/javascript" : "text/html",
                            "UTF-8", getAssets().open(asset));
                    } catch (IOException ignored) { }
                }
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
        });
        // ONLY this bundled, CSP-protected view has a bridge. The site view never does.
        web.addJavascriptInterface(new Bridge(), "Native");
        setContentView(web);
        web.loadUrl("https://" + HOST + "/");
    }

    void done(int id, int status, String body) {
        String js = "window.__done(" + id + "," + status + "," + JSONObject.quote(body == null ? "" : body) + ")";
        runOnUiThread(() -> {
            if (!destroyed) web.evaluateJavascript((foreground ? "" : "window.__siteBackground?.();") + js, null);
        });
    }

    void siteEvent(String name) {
        if (!destroyed) web.evaluateJavascript("window." + name + "?.()", null);
    }

    @Override protected void onStart() {
        super.onStart();
        foreground = true;
        if (site != null) site.resume();
    }

    @Override protected void onStop() {
        foreground = false;
        // Pause, not destroy: the person may switch to their mail app to fetch a code.
        if (site != null) {
            site.pause();
            site.status("Приложение свёрнуто: ассистент на паузе. Вернувшись, нажмите «Продолжить».", true);
            siteEvent("__siteBackground");
        }
        // The paused run cancels its own model request (Native.cancel). An ordinary chat request is left to finish.
        for (Thread t : mailJobs.values()) t.interrupt();
        super.onStop();
    }

    @Override protected void onDestroy() {
        destroyed = true;
        if (site != null) site.close();
        for (HttpURLConnection c : requests.values()) c.disconnect();
        for (Thread t : mailJobs.values()) t.interrupt();
        web.removeJavascriptInterface("Native");
        web.destroy();
        super.onDestroy();
    }

    private class Bridge {
        @JavascriptInterface public void remind(boolean on) {
            Reminder.schedule(MainActivity.this, on);
            if (on) runOnUiThread(() -> Reminder.channel(MainActivity.this));
        }

        @JavascriptInterface public void siteOpen(int id, String url) {
            runOnUiThread(() -> {
                try {
                    if (!foreground) throw new IllegalStateException("App is not visible");
                    if (site != null) site.close();
                    site = new SiteBrowser(MainActivity.this, url);
                    done(id, 200, "{}");
                } catch (Exception e) { done(id, 400, "Не удалось открыть HTTPS-сайт"); }
            });
        }

        @JavascriptInterface public void siteSnapshot(int id) {
            runOnUiThread(() -> {
                if (!foreground) done(id, 409, "Приложение скрыто");
                else if (site == null) done(id, 400, "Нет открытого сайта"); else site.snapshot(id);
            });
        }

        @JavascriptInterface public void siteAct(int id, String json) {
            runOnUiThread(() -> {
                if (!foreground) done(id, 409, "Приложение скрыто");
                else if (site == null) done(id, 400, "Нет открытого сайта"); else site.act(id, json);
            });
        }

        @JavascriptInterface public void siteStatus(String text, boolean paused) {
            runOnUiThread(() -> { if (site != null) site.status(text, paused); });
        }

        @JavascriptInterface public void siteClose() {
            runOnUiThread(() -> { if (site != null) { site.close(); site = null; } });
        }

        @JavascriptInterface public void cancel(int id) {
            HttpURLConnection c = requests.remove(id);
            if (c != null) new Thread(c::disconnect).start();
            Thread job = mailJobs.remove(id);
            if (job != null) job.interrupt();
        }

        @JavascriptInterface public void mailRead(int id, String json) {
            Thread thread = new Thread(() -> {
                try {
                    if (!foreground) throw new IllegalStateException("App is not visible");
                    JSONObject result = Mailbox.read(new JSONObject(json));
                    if (!Thread.currentThread().isInterrupted()) done(id, 200, result.toString());
                } catch (Exception e) {
                    // Never echo a password, mailbox body or provider error into the UI/model.
                    if (!Thread.currentThread().isInterrupted()) done(id, 200, "{\"reason\":\"Не удалось прочитать IMAP. Проверьте настройки или введите код вручную.\"}");
                } finally { mailJobs.remove(id); }
            });
            mailJobs.put(id, thread);
            thread.start();
        }

        @JavascriptInterface public void check(int id, String url) {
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

        @JavascriptInterface public void ask(int id, String url, String key, String body) {
            new Thread(() -> {
                HttpURLConnection c = null;
                try {
                    if (!url.startsWith("https://")) throw new IOException("API address must start with https://");
                    c = (HttpURLConnection) new URL(url).openConnection();
                    requests.put(id, c);
                    c.setInstanceFollowRedirects(false);
                    c.setConnectTimeout(30000);
                    c.setReadTimeout(120000);
                    c.setDoOutput(true);
                    c.setRequestProperty("Content-Type", "application/json");
                    c.setRequestProperty("Authorization", "Bearer " + key);
                    try (OutputStream out = c.getOutputStream()) { out.write(body.getBytes("UTF-8")); }
                    int status = c.getResponseCode();
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    try (InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream()) {
                        byte[] buffer = new byte[8192];
                        for (int n; in != null && (n = in.read(buffer)) != -1;) {
                            bytes.write(buffer, 0, n);
                            if (bytes.size() > 1024 * 1024) throw new IOException("API response too large");
                        }
                    }
                    done(id, status, new String(bytes.toByteArray(), "UTF-8"));
                } catch (Exception e) {
                    done(id, 0, e.getClass().getSimpleName() + ": request failed");
                } finally {
                    requests.remove(id);
                    if (c != null) c.disconnect();
                }
            }).start();
        }
    }
}
