package local.agent.control;

import android.app.Dialog;
import android.net.Uri;
import android.view.ViewGroup;
import android.view.Window;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Visible, unprivileged site WebView. Never add a JavascriptInterface here. */
final class SiteBrowser {
    private final MainActivity owner;
    private final Dialog dialog;
    private final WebView view;
    private final TextView status;
    private final Button next;
    private final String root;
    private final String snapshotScript;
    private final String actScript;
    private boolean loading = true;
    private volatile boolean closed;

    static String host(String url) {
        String h = Uri.parse(url).getHost();
        if (h == null) return "";
        return h.toLowerCase(java.util.Locale.ROOT).replaceFirst("^www\\.", "");
    }

    static boolean allowed(String url, String root) {
        Uri u = Uri.parse(url);
        String h = u.getHost();
        return !root.isEmpty() && "https".equals(u.getScheme()) && u.getUserInfo() == null && h != null &&
            (h.equalsIgnoreCase(root) || h.toLowerCase(java.util.Locale.ROOT).endsWith("." + root));
    }

    SiteBrowser(MainActivity owner, String url) throws Exception {
        this.owner = owner;
        root = host(url);
        if (!allowed(url, root) || "agent.local".equals(root)) throw new IllegalArgumentException("Нужен внешний HTTPS-сайт");
        snapshotScript = asset("site-snapshot.js");
        actScript = asset("site-act.js");
        dialog = new Dialog(owner, android.R.style.Theme_Material_Light_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout layout = new LinearLayout(owner);
        layout.setOrientation(LinearLayout.VERTICAL);
        status = new TextView(owner);
        status.setPadding(12, 8, 12, 8);
        status.setText("Открываю сайт…");
        layout.addView(status);
        LinearLayout bar = new LinearLayout(owner);
        next = new Button(owner);
        next.setText("Продолжить");
        next.setEnabled(false);
        next.setOnClickListener(v -> owner.siteEvent("__siteContinue"));
        Button stop = new Button(owner);
        stop.setText("Стоп/Закрыть");
        stop.setOnClickListener(v -> stop());
        bar.addView(next, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        bar.addView(stop, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        layout.addView(bar);
        view = new WebView(owner);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(false);
        view.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                return navigation(req.getUrl().toString());
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) { return navigation(url); }
            @Override public void onPageStarted(WebView v, String u, android.graphics.Bitmap icon) { loading = true; }
            @Override public void onPageFinished(WebView v, String u) { loading = false; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                // POST navigation skips shouldOverrideUrlLoading. External HTTPS is manual-only.
                boolean foreignMain = req.isForMainFrame() && !allowed(req.getUrl().toString(), root);
                if (foreignMain) owner.runOnUiThread(() -> {
                    if (!closed) {
                        status("Внешний вход: выполните его вручную и вернитесь на исходный сайт.", true);
                        owner.siteEvent("__siteBlocked");
                    }
                });
                // No access to the privileged bundled origin, including from subframes.
                if ((foreignMain && !"https".equals(req.getUrl().getScheme())) || "agent.local".equals(req.getUrl().getHost()))
                    return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
                return null;
            }
        });
        layout.addView(view, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        dialog.setContentView(layout);
        dialog.setOnCancelListener(d -> stop());
        dialog.show();
        dialog.getWindow().setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        view.loadUrl(url);
    }

    private boolean navigation(String url) {
        if (closed) return false;
        if (allowed(url, root)) return false;
        status("Внешний вход: выполните его вручную и вернитесь на исходный сайт.", true);
        owner.siteEvent("__siteBlocked");
        // No bridge exists here. A person may complete OAuth in this same visible view.
        Uri uri = Uri.parse(url);
        return !"https".equals(uri.getScheme()) || "agent.local".equals(uri.getHost());
    }

    private String asset(String name) throws Exception {
        try (InputStream in = owner.getAssets().open(name); ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) != -1;) bytes.write(buffer, 0, n);
            return bytes.toString("UTF-8");
        }
    }

    void status(String text, boolean paused) {
        if (closed) return;
        status.setText(text);
        next.setEnabled(paused);
    }

    void snapshot(int id) {
        if (closed) { owner.done(id, 400, "Окно сайта закрыто"); return; }
        if (loading) { owner.done(id, 200, "{\"loading\":true}"); return; }
        evaluate(id, snapshotScript);
    }

    void act(int id, String json) {
        try {
            if (closed || !allowed(view.getUrl(), root)) throw new Exception("Недопустимый домен страницы");
            JSONObject action = new JSONObject(json);
            action.put("root", root);
            String type = action.getString("type");
            if ("open".equals(type)) {
                String url = action.getString("url");
                if (!allowed(url, root)) throw new Exception("Отклонена ссылка на чужой домен");
                loading = true;
                view.loadUrl(url);
                owner.done(id, 200, "{\"ok\":true}");
            } else {
                if (!"fill".equals(type) && !"click".equals(type)) throw new Exception("Неизвестное действие");
                evaluate(id, actScript.replace("__RADAR_ACTION__", action.toString()));
            }
        } catch (Exception e) { owner.done(id, 400, e.getMessage()); }
    }

    private void evaluate(int id, String script) {
        view.evaluateJavascript(script, result -> {
            if (closed) return;
            try {
                Object parsed = new JSONTokener(result).nextValue();
                if (!(parsed instanceof String)) throw new Exception("Не удалось прочитать страницу");
                owner.done(id, 200, (String) parsed);
            } catch (Exception e) { owner.done(id, 400, "Не удалось прочитать страницу"); }
        });
    }

    private void stop() {
        close();
        owner.siteEvent("__siteStop");
    }

    void pause() { if (!closed) view.onPause(); }
    void resume() { if (!closed) view.onResume(); }

    void close() {
        if (closed) return;
        closed = true;
        view.stopLoading();
        view.loadUrl("about:blank");
        dialog.dismiss();
        view.destroy();
    }
}
