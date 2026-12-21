package local.agent.control;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Button;

public class MainActivity extends Activity {
    private EditText address;
    private WebView web;
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        address = new EditText(this);
        address.setSingleLine(true);
        address.setText("http://127.0.0.1:8000");
        Button open = new Button(this);
        open.setText("Connect to local agent");
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.setWebViewClient(new WebViewClient());
        open.setOnClickListener(v -> web.loadUrl(address.getText().toString().trim()));
        root.addView(address);
        root.addView(open);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        web.loadUrl(address.getText().toString());
    }
}
