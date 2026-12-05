package app.vigia.android;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.graphics.Color;
import android.graphics.Typeface;
import android.content.res.Configuration;
import android.view.View;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

public final class WorkspaceActivity extends Activity {
    private static final String HOST = "workspace-app-63o.pages.dev";
    private static final int PICK_FILE = 501;
    private static final List<String> ENTRY_PATHS = Arrays.asList(
            "/dashboard", "/checklist", "/checklist-agentes", "/quejas", "/inventory",
            "/food-service", "/promos-tienda", "/cambios-precio", "/planimetria-tienda",
            "/report", "/semaforo-agentes", "/comprobantes", "/localizacion");

    private WebView workspace;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri entry = getIntent().getData();
        if (entry == null || !"vigia-workspace".equals(entry.getScheme())
                || !HOST.equals(entry.getHost()) || entry.getPath() == null
                || !ENTRY_PATHS.contains(entry.getPath())) {
            finish();
            return;
        }

        Uri destination = new Uri.Builder().scheme("https").authority(HOST)
                .path(entry.getPath()).build();

        String preference = getIntent().getStringExtra("vigia_palette");
        boolean dark = "dark".equals(preference) || (!"light".equals(preference)
                && (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                    == Configuration.UI_MODE_NIGHT_YES);
        int surface = Color.parseColor(dark ? "#262824" : "#EAE6DF");
        int border = Color.parseColor(dark ? "#3E3A33" : "#D3CDC4");
        int ink = Color.parseColor(dark ? "#F8F1E7" : "#302C28");
        int accent = Color.parseColor(dark ? "#FFB477" : "#A1461C");
        getWindow().setStatusBarColor(surface);
        getWindow().setNavigationBarColor(surface);
        int systemUiFlags = dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (!dark && Build.VERSION.SDK_INT >= 26) systemUiFlags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        getWindow().getDecorView().setSystemUiVisibility(systemUiFlags);
        LinearLayout screen = new LinearLayout(this);
        screen.setBackgroundColor(surface);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });

        LinearLayout controls = new LinearLayout(this);
        Button close = new Button(this, null, android.R.attr.borderlessButtonStyle);
        close.setText("Volver a Vigía");
        close.setAllCaps(false);
        close.setOnClickListener(view -> finish());
        controls.addView(close, new LinearLayout.LayoutParams(0, dp(48), 1));
        Button browser = new Button(this, null, android.R.attr.borderlessButtonStyle);
        browser.setText("Abrir en navegador");
        browser.setAllCaps(false);
        browser.setOnClickListener(view -> {
            String url = workspace.getUrl();
            Uri current = url == null ? destination : Uri.parse(url);
            openBrowser(isWorkspace(current) ? current : destination);
        });
        controls.addView(browser, new LinearLayout.LayoutParams(0, dp(48), 1));
        for (Button button : new Button[]{close, browser}) {
            button.setTextSize(14);
            button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        }
        close.setTextColor(accent);
        browser.setTextColor(ink);
        screen.addView(controls);
        View divider = new View(this);
        divider.setBackgroundColor(border);
        screen.addView(divider, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(1)));

        final String mobileStyles = readAsset("workspace-mobile.css");
        final String paletteScript = readAsset("workspace-palette.js");
        workspace = new WebView(this);
        workspace.setBackgroundColor(surface);
        WebSettings settings = workspace.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        workspace.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                applyMobileStyles(view, url, mobileStyles, dark, paletteScript);
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                applyMobileStyles(view, url, mobileStyles, dark, paletteScript);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame() || isWorkspace(request.getUrl())) return false;
                if (request.hasGesture() && "https".equals(request.getUrl().getScheme())) {
                    openBrowser(request.getUrl());
                }
                return true;
            }
        });
        workspace.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), PICK_FILE);
                } catch (ActivityNotFoundException failure) {
                    finishFileChoice(null);
                }
                return true;
            }
        });

        screen.addView(workspace, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));
        setContentView(screen);
        if (state == null || workspace.restoreState(state) == null) {
            workspace.loadUrl(destination.toString());
        }
    }

    private String readAsset(String name) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                getAssets().open(name), StandardCharsets.UTF_8))) {
            StringBuilder css = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) css.append(line).append('\n');
            return css.toString();
        } catch (IOException ignored) {
            return "";
        }
    }

    private static void applyMobileStyles(WebView view, String url, String css, boolean dark, String paletteScript) {
        if (url == null || css.isEmpty() || !isWorkspace(Uri.parse(url))) return;
        view.evaluateJavascript("(function(){"
                + "if(!document.documentElement||location.origin!=='https://" + HOST + "')return;"
                + "document.documentElement.setAttribute('data-vigia-workspace-route',location.pathname);"
                + "document.documentElement.setAttribute('data-vigia-palette','" + (dark ? "dark" : "light") + "');"
                + "if(document.getElementById('vigia-mobile-css'))return;"
                + "var style=document.createElement('style');style.id='vigia-mobile-css';"
                + "style.textContent=" + JSONObject.quote(css) + ";"
                + "(document.head||document.documentElement).appendChild(style);"
                + paletteScript + "\n})();", null);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static boolean isWorkspace(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private void openBrowser(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException ignored) {
            // Keep the current page available.
        }
    }

    private void finishFileChoice(Uri[] result) {
        if (fileCallback == null) return;
        ValueCallback<Uri[]> callback = fileCallback;
        fileCallback = null;
        callback.onReceiveValue(result);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_FILE) {
            finishFileChoice(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
        }
    }

    @Override
    public void onBackPressed() {
        if (workspace != null && workspace.canGoBack()) workspace.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        if (workspace != null) workspace.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onDestroy() {
        finishFileChoice(null);
        if (workspace != null) {
            workspace.stopLoading();
            workspace.destroy();
        }
        super.onDestroy();
    }
}
