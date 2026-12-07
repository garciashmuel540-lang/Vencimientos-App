package app.vigia.android;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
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
    private static final int MARCAJE_LOCATION = 503;
    private static final List<String> ENTRY_PATHS = Arrays.asList(
            "/dashboard", "/checklist", "/checklist-agentes", "/quejas", "/inventory",
            "/food-service", "/promos-tienda", "/cambios-precio", "/planimetria-tienda",
            "/report", "/semaforo-agentes", "/comprobantes", "/localizacion");

    private WebView workspace;
    private ValueCallback<Uri[]> fileCallback;
    private PermissionRequest pendingCamera;
    private GeolocationPermissions.Callback pendingLocation;
    private String pendingLocationOrigin;
    private boolean entryShortcutLoaded;
    private AlertDialog locationPrompt;
    private Boolean locationApproved;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri entry = getIntent().getData();
        String path = entry == null ? null : entry.getPath();
        boolean entryShortcut = "/entrada".equals(path);
        boolean marcaje = entry != null && "vigia-marcaje".equals(entry.getScheme())
                && MARCAJE_HOST.equals(entry.getHost())
                && (path == null || path.isEmpty() || "/".equals(path) || entryShortcut);
        // Only the entry shortcut can request location, and only when Vigía's
        // location-blocking preference explicitly allows it.
        boolean locationAllowed = marcaje && entryShortcut
                && "true".equals(getIntent().getStringExtra("permitir_ubicacion"));
        boolean workspaceEntry = entry != null && "vigia-workspace".equals(entry.getScheme())
                && HOST.equals(entry.getHost()) && ENTRY_PATHS.contains(entry.getPath());
        if (!marcaje && !workspaceEntry) {
            finish();
            return;
        }

        Uri destination = new Uri.Builder().scheme("https")
                .authority(marcaje ? MARCAJE_HOST : HOST)
                .path(marcaje ? "/" : entry.getPath()).build();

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
        if (marcaje) {
            TextView status = new TextView(this);
            status.setText(locationAllowed ? "Marcar entrada" : "Ubicación bloqueada");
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

        final String mobileStyles = marcaje ? "" : readAsset("workspace-mobile.css");
        final String frameScript = marcaje ? "" : readAsset("workspace-frames.js");
        final String entryScript = marcaje && entryShortcut ? readAsset("marcaje-entry.js") : "";
        workspace = new WebView(this);
        WebSettings settings = workspace.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setAllowFileAccess(false);
        settings.setGeolocationEnabled(locationAllowed);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        workspace.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                applyMobileStyles(view, url, mobileStyles, frameScript);
                if (!entryScript.isEmpty() && !entryShortcutLoaded && url != null
                        && isMarcaje(Uri.parse(url)) && "/".equals(Uri.parse(url).getPath())) {
                    entryShortcutLoaded = true;
                    view.evaluateJavascript(entryScript, null);
                }
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                applyMobileStyles(view, url, mobileStyles, frameScript);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                if (marcaje) return !isMarcaje(request.getUrl());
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
                if (!locationAllowed || !isMarcajePage() || !isMarcaje(Uri.parse(origin))) {
                    callback.invoke(origin, false, false);
                } else if (locationApproved != null) {
                    callback.invoke(origin, locationApproved && hasLocationPermission(), false);
                } else if (pendingLocation == null && pendingCamera == null) {
                    pendingLocation = callback;
                    pendingLocationOrigin = origin;
                    locationPrompt = new AlertDialog.Builder(WorkspaceActivity.this)
                            .setTitle("Compartir ubicación con Marcaje")
                            .setMessage("Marcaje solicita la ubicación del celular para esta entrada.")
                            .setNegativeButton("Bloquear", (dialog, which) -> finishLocationRequest(false))
                            .setPositiveButton("Compartir", (dialog, which) -> {
                                if (hasLocationPermission()) finishLocationRequest(true);
                                else requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,
                                        Manifest.permission.ACCESS_COARSE_LOCATION}, MARCAJE_LOCATION);
                            })
                            .setOnCancelListener(dialog -> finishLocationRequest(false))
                            .show();
                } else {
                    callback.invoke(origin, false, false);
                }
            }

            @Override
            public void onGeolocationPermissionsHidePrompt() {
                if (locationPrompt != null) locationPrompt.dismiss();
                locationPrompt = null;
                finishLocationRequest(false);
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (!marcaje || !canUseMarcajeCamera(request)) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else if (pendingCamera == null && pendingLocation == null) {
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

    private boolean isMarcajePage() {
        String url = workspace.getUrl();
        return url != null && isMarcaje(Uri.parse(url));
    }

    private boolean canUseMarcajeCamera(PermissionRequest request) {
        return isMarcajePage() && isMarcaje(request.getOrigin())
                && Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void finishLocationRequest(boolean allowed) {
        if (pendingLocation == null) return;
        GeolocationPermissions.Callback callback = pendingLocation;
        String origin = pendingLocationOrigin;
        pendingLocation = null;
        pendingLocationOrigin = null;
        locationApproved = allowed;
        callback.invoke(origin, allowed, false);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == MARCAJE_LOCATION) {
            finishLocationRequest(isMarcajePage() && hasLocationPermission());
            return;
        }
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
        if (locationPrompt != null) locationPrompt.dismiss();
        finishLocationRequest(false);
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
