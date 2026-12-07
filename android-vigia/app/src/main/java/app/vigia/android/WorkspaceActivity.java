package app.vigia.android;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.graphics.Typeface;
import android.view.View;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.view.Gravity;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;

public final class WorkspaceActivity extends Activity {
    private static final String HOST = "workspace-app-63o.pages.dev";
    private static final String MARCAJE_HOST = "marcajeampm.vercel.app";
    private static final int PICK_FILE = 501;
    private static final int MARCAJE_CAMERA = 502;
    private static final List<String> ENTRY_PATHS = Arrays.asList(
            "/dashboard", "/checklist", "/checklist-agentes", "/quejas", "/inventory",
            "/food-service", "/promos-tienda", "/cambios-precio", "/planimetria-tienda",
            "/report", "/semaforo-agentes", "/comprobantes", "/localizacion");

    private WebView workspace;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingCamera;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri entry = getIntent().getData();
        boolean privateMarcaje = entry != null && "vigia-marcaje".equals(entry.getScheme())
                && MARCAJE_HOST.equals(entry.getHost())
                && (entry.getPath() == null || entry.getPath().isEmpty() || "/".equals(entry.getPath()));
        boolean workspaceEntry = entry != null && "vigia-workspace".equals(entry.getScheme())
                && HOST.equals(entry.getHost()) && ENTRY_PATHS.contains(entry.getPath());
        if (!privateMarcaje && !workspaceEntry) {
            finish();
            return;
        }

        Uri destination = new Uri.Builder().scheme("https")
                .authority(privateMarcaje ? MARCAJE_HOST : HOST)
                .path(privateMarcaje ? "/" : entry.getPath()).build();

        LinearLayout screen = new LinearLayout(this);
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
        close.setTextSize(14);
        close.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        if (privateMarcaje) {
            TextView status = new TextView(this);
            status.setText("Ubicación bloqueada");
            status.setGravity(Gravity.CENTER);
            status.setTextSize(14);
            controls.addView(status, new LinearLayout.LayoutParams(0, dp(48), 1));
        } else {
            Button browser = new Button(this, null, android.R.attr.borderlessButtonStyle);
            browser.setText("Abrir en navegador");
            browser.setAllCaps(false);
            browser.setTextSize(14);
            browser.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            browser.setOnClickListener(view -> {
                String url = workspace.getUrl();
                Uri current = url == null ? destination : Uri.parse(url);
                openBrowser(isWorkspace(current) ? current : destination);
            });
            controls.addView(browser, new LinearLayout.LayoutParams(0, dp(48), 1));
        }
        screen.addView(controls);

        final String mobileStyles = privateMarcaje ? "" : readAsset("workspace-mobile.css");
        final String frameScript = privateMarcaje ? "" : readAsset("workspace-frames.js");
        workspace = new WebView(this);
        WebSettings settings = workspace.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setAllowFileAccess(false);
        if (privateMarcaje) settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        workspace.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                applyMobileStyles(view, url, mobileStyles, frameScript);
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                applyMobileStyles(view, url, mobileStyles, frameScript);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                if (privateMarcaje) return !isMarcaje(request.getUrl());
                if (isWorkspace(request.getUrl())) return false;
                if (request.hasGesture() && "https".equals(request.getUrl().getScheme())) {
                    openBrowser(request.getUrl());
                }
                return true;
            }
        });
        workspace.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                callback.invoke(origin, false, false);
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (!privateMarcaje || !canUseMarcajeCamera(request)) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else if (pendingCamera == null) {
                    pendingCamera = request;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, MARCAJE_CAMERA);
                } else {
                    request.deny();
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingCamera == request) pendingCamera = null;
            }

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

    private static void applyMobileStyles(WebView view, String url, String css, String frameScript) {
        if (url == null || css.isEmpty() || !isWorkspace(Uri.parse(url))) return;
        view.evaluateJavascript("(function(){"
                + "if(!document.documentElement||location.origin!=='https://" + HOST + "')return;"
                + "document.documentElement.setAttribute('data-vigia-workspace-route',location.pathname);"
                + "if(document.getElementById('vigia-mobile-css'))return;"
                + "var style=document.createElement('style');style.id='vigia-mobile-css';"
                + "style.textContent=" + JSONObject.quote(css) + ";"
                + "(document.head||document.documentElement).appendChild(style);"
                + frameScript + "\n})();", null);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private static boolean isWorkspace(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private static boolean isMarcaje(Uri uri) {
        return "https".equals(uri.getScheme()) && MARCAJE_HOST.equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private boolean canUseMarcajeCamera(PermissionRequest request) {
        String url = workspace.getUrl();
        return url != null && isMarcaje(Uri.parse(url)) && isMarcaje(request.getOrigin())
                && Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != MARCAJE_CAMERA || pendingCamera == null) return;
        PermissionRequest request = pendingCamera;
        pendingCamera = null;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED
                && canUseMarcajeCamera(request)) {
            request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else {
            request.deny();
        }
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
        if (pendingCamera != null) {
            pendingCamera.deny();
            pendingCamera = null;
        }
        finishFileChoice(null);
        if (workspace != null) {
            workspace.stopLoading();
            workspace.destroy();
        }
        super.onDestroy();
    }
}
