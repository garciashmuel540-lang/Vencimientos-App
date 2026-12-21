package app.vigia.android;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsService;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;

import java.util.Collections;
import org.json.JSONException;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String SITE = "https://vencimientos-app-liart.vercel.app/";
    private static final Uri ORIGIN = Uri.parse("https://vencimientos-app-liart.vercel.app");
    private static final String CROP_READY = "{\"type\":\"vigia-workspace-auto-crop-ready\"}";
    private static final int ACCENT = Color.rgb(72, 99, 51);
    private static final int INK = Color.rgb(48, 44, 40);

    private final Handler main = new Handler(Looper.getMainLooper());
    private CustomTabsServiceConnection browserConnection;
    private CustomTabsSession browserSession;
    private String browserPackage;
    private boolean originValidated, pageLoaded, channelRequested, cropReady;
    private WorkspaceCrop activeCrop;
    private RmhAccess rmhAccess;
    private LinearLayout screen;
    private TextView title;
    private TextView detail;
    private Button action;
    private boolean resumed;
    private boolean openOnResume;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        openOnResume = state == null;
        rmhAccess = new RmhAccess(this);

        screen = new LinearLayout(this);
        screen.setGravity(Gravity.CENTER);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setBackgroundColor(Color.rgb(234, 230, 223));
        screen.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                view.setPadding(dp(24) + bars.left, bars.top, dp(24) + bars.right, bars.bottom);
            } else {
                view.setPadding(dp(24), 0, dp(24), 0);
            }
            return insets;
        });

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_vigia);
        screen.addView(logo, new LinearLayout.LayoutParams(dp(96), dp(96)));

        title = new TextView(this);
        title.setGravity(Gravity.CENTER);
        title.setTextSize(26);
        title.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        title.setTextColor(INK);
        if (Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        addWithTopMargin(title, 20);

        detail = new TextView(this);
        detail.setGravity(Gravity.CENTER);
        detail.setTextSize(16);
        detail.setTextColor(INK);
        detail.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        addWithTopMargin(detail, 12);

        action = new Button(this);
        action.setAllCaps(false);
        action.setTextColor(Color.WHITE);
        action.setBackgroundTintList(ColorStateList.valueOf(ACCENT));
        action.setMinHeight(dp(48));
        addWithTopMargin(action, 20);
        setContentView(screen);
        show(R.string.app_name, 0, R.string.open_vigia, this::openSite);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (openOnResume) {
            openOnResume = false;
            openSite();
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        releaseBrowserConnection();
        super.onDestroy();
    }

    private void openSite() {
        Uri.Builder url = Uri.parse(SITE).buildUpon();
        if (!BuildConfig.DEBUG) {
            url.appendQueryParameter("vigiaAndroid", Integer.toString(BuildConfig.VERSION_CODE));
            url.appendQueryParameter("vigiaMarcajePrivado", "1");
            url.appendQueryParameter("vigiaMarcajeEntrada", "1");
        }
        Uri uri = url.build();
        String provider = CustomTabsClient.getPackageName(
                this, Collections.singletonList("com.android.chrome"), true);
        if (provider == null) provider = CustomTabsClient.getPackageName(this, null);

        if (browserSession != null) {
            launchWebSession(uri, browserPackage);
            return;
        }
        if (provider == null || browserConnection != null) {
            if (browserConnection == null) openFallback(uri, null);
            return;
        }

        String browser = provider;
        CustomTabsServiceConnection connection = new CustomTabsServiceConnection() {
            @Override
            public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                if (browserConnection != this) return;
                client.warmup(0);
                browserSession = client.newSession(cropCallback);
                browserPackage = browser;
                if (resumed) {
                    if (browserSession == null) {
                        releaseBrowserConnection();
                        openFallback(uri, browser);
                    } else {
                        browserSession.validateRelationship(CustomTabsService.RELATION_USE_AS_ORIGIN, ORIGIN, null);
                        launchWebSession(uri, browser);
                    }
                } else {
                    releaseBrowserConnection();
                }
            }

            @Override
            public void onServiceDisconnected(ComponentName name) {
                if (browserConnection != this) return;
                releaseBrowserConnection();
                if (resumed) openFallback(uri, browser);
            }
        };

        browserConnection = connection;
        if (!CustomTabsClient.bindCustomTabsService(this, browser, connection)) {
            browserConnection = null;
            openFallback(uri, browser);
            return;
        }
        main.postDelayed(() -> {
            if (browserConnection != connection || browserSession != null) return;
            releaseBrowserConnection();
            if (resumed) openFallback(uri, browser);
        }, 1800);
    }

    private final CustomTabsCallback cropCallback = new CustomTabsCallback() {
        @Override public void onRelationshipValidationResult(int relation, Uri uri, boolean result, Bundle extras) {
            if (relation != CustomTabsService.RELATION_USE_AS_ORIGIN || !ORIGIN.equals(uri)) return;
            originValidated = result;
            openCropChannel();
        }

        @Override public void onNavigationEvent(int event, Bundle extras) {
            if (event == NAVIGATION_STARTED) {
                cropReady = false;
                channelRequested = false;
                pageLoaded = false;
                cancelCrop();
            } else if (event == NAVIGATION_FINISHED) {
                pageLoaded = true;
                openCropChannel();
            }
        }

        @Override public void onMessageChannelReady(Bundle extras) {
            cropReady = true;
            sendCrop(CROP_READY);
            sendCrop("{\"type\":\"vigia-rmh-ready\",\"configured\":" + (rmhAccess != null && rmhAccess.hasConfig()) + "}");
        }

        @Override public void onPostMessage(String message, Bundle extras) {
            if (!cropReady || message == null || message.length() > 65536) return;
            try {
                JSONObject request = new JSONObject(message);
                String type = request.optString("type");
                String id = request.optString("id");
                if (!id.matches("[a-f0-9-]{36}")) return;

                if ("vigia-workspace-crop-request".equals(type)) {
                    if (message.length() > 1600) return;
                    if (activeCrop == null) {
                        activeCrop = WorkspaceCrop.open(MainActivity.this, main, request, result -> {
                            activeCrop = null;
                            sendCrop(result);
                        });
                        if (activeCrop != null) return;
                    }
                    sendCrop("{\"type\":\"vigia-workspace-crop\",\"id\":" + JSONObject.quote(id) + ",\"image\":null}"
                            );
                               return;
                    }

if ("vigia-rmh-config-request".equals(type)) {
main.post(() -> rmhAccess.showConfigDialog(MainActivity.this, configured ->
sendCrop("{\"type\":\"vigia-rmh-config\",\"id\":" + JSONObject.quote(id)
+ ",\"configured\":" + configured + "}")));
return;
}

if ("vigia-rmh-detect-store-request".equals(type)) {
RmhClient.detectStore(rmhAccess, id, result -> main.post(() -> sendCrop(result)));
return;
}

if ("vigia-rmh-hold-request".equals(type)) {
JSONObject payload = request.optJSONObject("payload");
if (payload == null) {
sendCrop("{\"type\":\"vigia-rmh-hold\",\"id\":" + JSONObject.quote(id)
+ ",\"error\":\"Faltan los datos del lote para enviar a RMH.\"}");
return;
}
RmhClient.createTransactionHold(rmhAccess, id, payload,
result -> main.post(() -> sendCrop(result)));
}
                } catch (JSONException ignored) {
                // Ignore messages outside the crop/RMH protocol.
            }
        }
    };

    private void cancelCrop() {
        if (activeCrop == null) return;
        activeCrop.close();
        activeCrop = null;
    }

    private void openCropChannel() {
        if (browserSession != null && originValidated && pageLoaded && !channelRequested) {
            channelRequested = browserSession.requestPostMessageChannel(ORIGIN, ORIGIN, new Bundle());
        }
    }

    private boolean sendCrop(String message) {
        return cropReady && browserSession != null
                && browserSession.postMessage(message, null) == CustomTabsService.RESULT_SUCCESS;
    }

    private void launchWebSession(Uri uri, String browser) {
        try {
            new TrustedWebActivityIntentBuilder(uri).build(browserSession).launchTrustedWebActivity(this);
        } catch (ActivityNotFoundException ignored) {
            releaseBrowserConnection();
            openFallback(uri, browser);
        }
    }

    private void releaseBrowserConnection() {
        cancelCrop();
        cropReady = false;
        pageLoaded = false;
        originValidated = false;
        channelRequested = false;
        browserSession = null;
        browserPackage = null;
        if (browserConnection != null) {
            unbindService(browserConnection);
            browserConnection = null;
        }
    }

    private void openFallback(Uri uri, String provider) {
        if (provider != null) {
            CustomTabsIntent tab = new CustomTabsIntent.Builder().build();
            tab.intent.setPackage(provider);
            try {
                tab.launchUrl(this, uri);
                return;
            } catch (ActivityNotFoundException ignored) {
                // Try another installed browser.
            }
        }
        if (!openInBrowser(uri)) {
            show(R.string.app_name, R.string.no_browser, R.string.retry, this::openSite);
        }
    }

    private boolean openInBrowser(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE));
            return true;
        } catch (ActivityNotFoundException ignored) {
            return false;
        }
    }

    private void show(int titleId, int detailId, int actionId, Runnable click) {
        title.setText(titleId);
        detail.setVisibility(detailId == 0 ? View.GONE : View.VISIBLE);
        if (detailId != 0) detail.setText(detailId);
        action.setVisibility(actionId == 0 ? View.GONE : View.VISIBLE);
        if (actionId != 0) action.setText(actionId);
        action.setOnClickListener(click == null ? null : view -> click.run());
    }

    private void addWithTopMargin(View view, int margin) {
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        layout.topMargin = dp(margin);
        screen.addView(view, layout);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
