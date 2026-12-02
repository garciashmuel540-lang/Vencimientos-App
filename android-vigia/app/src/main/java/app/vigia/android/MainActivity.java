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

import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;
import androidx.browser.trusted.TrustedWebActivityIntentBuilder;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String SITE = "https://vencimientos-app-liart.vercel.app/";
    private static final String RELEASES =
            "https://github.com/garciashmuel540-lang/Vencimientos-App/releases/";
    private static final String REQUIRED_VERSION = "requiredVersion";
    private static final int ACCENT = Color.rgb(72, 99, 51);
    private static final int INK = Color.rgb(48, 44, 40);

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private CustomTabsServiceConnection browserConnection;
    private LinearLayout screen;
    private TextView title;
    private TextView detail;
    private Button action;
    private boolean checking;
    private boolean resumed;
    private boolean openOnResume;
    private int required;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        openOnResume = state == null;
        required = getPreferences(MODE_PRIVATE).getInt(REQUIRED_VERSION, 0);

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
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        checkVersion();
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
        network.shutdownNow();
        super.onDestroy();
    }

    private void checkVersion() {
        if (checking) return;
        checking = true;
        if (required > BuildConfig.VERSION_CODE) {
            showUpdate();
        } else {
            show(R.string.app_name, R.string.checking, 0, null);
        }
        if (BuildConfig.DEBUG) {
            finishCheck(0);
            return;
        }
        network.execute(() -> {
            int latest = 0;
            try {
                latest = latestVersion();
            } catch (Exception ignored) {
                // A temporary connection failure must preserve a known requirement.
            }
            int result = latest;
            main.post(() -> finishCheck(result));
        });
    }

    private void finishCheck(int latest) {
        checking = false;
        if (isDestroyed()) return;
        if (latest > required) {
            required = latest;
            getPreferences(MODE_PRIVATE).edit().putInt(REQUIRED_VERSION, required).apply();
        }
        if (required > BuildConfig.VERSION_CODE) {
            openOnResume = false;
            showUpdate();
        } else if (resumed && openOnResume) {
            openOnResume = false;
            showOpen();
            openSite();
        } else {
            showOpen();
        }
    }

    private int latestVersion() throws Exception {
        URL url = new URL(RELEASES + "latest/download/vigia-android.json?t=" + System.currentTimeMillis());
        HttpURLConnection connection = (HttpURLConnection) url.openConnection();
        connection.setConnectTimeout(4000);
        connection.setReadTimeout(4000);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept", "application/json");
        try {
            if (connection.getResponseCode() != 200) return 0;
            try (InputStream stream = connection.getInputStream()) {
                ByteArrayOutputStream data = new ByteArrayOutputStream();
                byte[] chunk = new byte[512];
                int length;
                while ((length = stream.read(chunk)) != -1) {
                    data.write(chunk, 0, length);
                    if (data.size() > 4096) throw new IOException("El manifiesto excede el tamaño esperado");
                }
                Object value = new JSONObject(new String(data.toByteArray(), StandardCharsets.UTF_8))
                        .opt("versionCode");
                if (!(value instanceof Integer) && !(value instanceof Long)) return 0;
                long version = ((Number) value).longValue();
                return version > 0 && version <= 2100000000 ? (int) version : 0;
            }
        } finally {
            connection.disconnect();
        }
    }

    private void showUpdate() {
        show(R.string.update_required, R.string.install_instructions, R.string.update_action, () -> {
            Uri apk = Uri.parse(RELEASES + "download/android-" + required + "/Vigia.apk");
            if (!openInBrowser(apk)) {
                show(R.string.update_required, R.string.no_browser, R.string.retry, this::checkVersion);
            }
        });
    }

    private void showOpen() {
        show(R.string.app_name, 0, R.string.open_vigia, () -> {
            openOnResume = true;
            checkVersion();
        });
    }

    private void openSite() {
        Uri.Builder url = Uri.parse(SITE).buildUpon();
        if (!BuildConfig.DEBUG) {
            url.appendQueryParameter("vigiaAndroid", Integer.toString(BuildConfig.VERSION_CODE));
        }
        Uri uri = url.build();
        String provider = CustomTabsClient.getPackageName(
                this, Collections.singletonList("com.android.chrome"), true);
        if (provider == null) provider = CustomTabsClient.getPackageName(this, null);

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
                CustomTabsSession session = client.newSession(null);
                if (resumed && required <= BuildConfig.VERSION_CODE) {
                    if (session == null) {
                        openFallback(uri, browser);
                    } else {
                        try {
                            new TrustedWebActivityIntentBuilder(uri).build(session)
                                    .launchTrustedWebActivity(MainActivity.this);
                        } catch (ActivityNotFoundException ignored) {
                            openFallback(uri, browser);
                        }
                    }
                }
                releaseBrowserConnection();
            }

            @Override
            public void onServiceDisconnected(ComponentName name) {
                if (browserConnection != this) return;
                releaseBrowserConnection();
                if (resumed && required <= BuildConfig.VERSION_CODE) openFallback(uri, browser);
            }
        };

        browserConnection = connection;
        if (!CustomTabsClient.bindCustomTabsService(this, browser, connection)) {
            browserConnection = null;
            openFallback(uri, browser);
            return;
        }
        main.postDelayed(() -> {
            if (browserConnection != connection) return;
            releaseBrowserConnection();
            if (resumed && required <= BuildConfig.VERSION_CODE) openFallback(uri, browser);
        }, 1800);
    }

    private void releaseBrowserConnection() {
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
