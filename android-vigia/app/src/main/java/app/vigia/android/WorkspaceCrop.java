package app.vigia.android;

import android.app.Presentation;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.SystemClock;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.function.Consumer;

final class WorkspaceCrop {
    private static final String HOST = "workspace-app-63o.pages.dev";
    private static final String DASHBOARD = "https://" + HOST + "/dashboard";
    private final Handler ui;
    private final Consumer<String> reply;
    private final long expiry = SystemClock.uptimeMillis() + 10_000;
    private final String id;
    private final String probe;
    private WebView view;
    private Presentation presentation;
    private VirtualDisplay display;
    private ImageReader imageReader;
    private boolean finished;

    static WorkspaceCrop open(Context context, Handler ui, JSONObject request, Consumer<String> reply) {
        String id = request.optString("id");
        String accountId = request.optString("accountId");
        String anchor = request.optString("anchor");
        String publishedAt = request.optString("publishedAt");
        String attachment = request.optString("attachment");
        if (!id.matches("[a-f0-9-]{36}") || !"/dashboard".equals(request.optString("path"))
                || !accountId.matches("[A-Za-z0-9_-]{1,100}") || anchor.length() > 100
                || publishedAt.length() > 30 || attachment.length() > 500
                || (!attachment.isEmpty() && !attachment.startsWith(
                    "https://ezjofbioyuodoblrujmm.supabase.co/storage/v1/object/public/workspace-images/"))
                || (anchor.isEmpty() && attachment.isEmpty())
                || (publishedAt.isEmpty() && anchor.length() < 16)) {
            return null;
        }
        try (InputStream input = context.getAssets().open("workspace-crop.js");
             ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
            String probe = "(" + new String(bytes.toByteArray(), StandardCharsets.UTF_8) + ")("
                    + JSONObject.quote(accountId) + "," + JSONObject.quote(anchor) + ","
                    + JSONObject.quote(publishedAt) + "," + JSONObject.quote(attachment) + ")";
            WorkspaceCrop crop = new WorkspaceCrop(ui, id, probe, reply);
            try {
                crop.load(context);
                return crop;
            } catch (RuntimeException unavailable) {
                crop.close();
                return null;
            }
        } catch (IOException unavailable) {
            return null;
        }
    }

    private WorkspaceCrop(Handler ui, String id, String probe, Consumer<String> reply) {
        this.ui = ui;
        this.id = id;
        this.probe = probe;
        this.reply = reply;
    }

    private void load(Context context) {
        float density = context.getResources().getDisplayMetrics().density;
        int width = Math.round(414 * density);
        int height = Math.round(780 * density);
        attachDisplay(context, width, height);
        view = new WebView(presentation == null ? context : presentation.getContext());
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
                return request.isForMainFrame() && !isDashboard(request.getUrl());
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView web, WebResourceRequest request) {
                String method = request.getMethod();
                if ("https".equals(request.getUrl().getScheme())
                        && ("GET".equals(method) || "HEAD".equals(method) || "OPTIONS".equals(method))) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }

            @Override public boolean onRenderProcessGone(WebView web, android.webkit.RenderProcessGoneDetail detail) {
                complete(null);
                return true;
            }
        });
        if (presentation != null) presentation.setContentView(view);
        view.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
        view.layout(0, 0, width, height);
        view.loadUrl(DASHBOARD);
        ui.postDelayed(this::inspect, 350);
        ui.postAtTime(() -> complete(null), this, expiry);
    }

    // A private display lets WebView paint a real frame without leaving Sôm.
    private void attachDisplay(Context context, int width, int height) {
        try {
            imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
            imageReader.setOnImageAvailableListener(reader -> {
                try (Image frame = reader.acquireLatestImage()) {
                    // Release each frame so the virtual display keeps rendering.
                } catch (IllegalStateException closed) {
                    // The capture already ended.
                }
            }, ui);
            DisplayManager manager = context.getSystemService(DisplayManager.class);
            display = manager.createVirtualDisplay("Vigía Workspace", width, height,
                    context.getResources().getDisplayMetrics().densityDpi, imageReader.getSurface(),
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY | DisplayManager.VIRTUAL_DISPLAY_FLAG_PRESENTATION);
            if (display == null) {
                closeDisplay();
                return;
            }
            presentation = new Presentation(context, display.getDisplay());
            Window window = presentation.getWindow();
            window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
            presentation.show();
            window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT);
        } catch (RuntimeException unavailable) {
            closeDisplay();
        }
    }

    private static boolean isDashboard(Uri url) {
        return "https".equals(url.getScheme()) && HOST.equals(url.getHost()) && "/dashboard".equals(url.getPath());
    }

    private void inspect() {
        if (finished) return;
        if (view.getUrl() == null || !isDashboard(Uri.parse(view.getUrl()))) {
            retry();
            return;
        }
        view.evaluateJavascript(probe, result -> {
            if (finished) return;
            if (result == null || "null".equals(result)) {
                retry();
                return;
            }
            try {
                JSONObject bounds = new JSONObject(result);
                if (presentation == null) {
                    ui.postAtTime(() -> { if (!finished) capture(bounds); }, this, SystemClock.uptimeMillis() + 200);
                } else {
                    view.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                        @Override public void onComplete(long requestId) {
                            if (!finished) view.postOnAnimation(() -> { if (!finished) capture(bounds); });
                        }
                    });
                    view.invalidate();
                }
            } catch (JSONException | RuntimeException unavailable) {
                complete(null);
            }
        });
    }

    private void retry() {
        if (!finished) ui.postAtTime(this::inspect, this, SystemClock.uptimeMillis() + 350);
    }

    private void capture(JSONObject bounds) {
        if (view.getUrl() == null || !isDashboard(Uri.parse(view.getUrl()))) {
            complete(null);
            return;
        }
        double width = bounds.optDouble("width");
        double height = bounds.optDouble("height");
        double left = bounds.optDouble("left");
        double top = bounds.optDouble("top");
        double right = bounds.optDouble("right");
        double bottom = bounds.optDouble("bottom");
        if (!(width > 0 && height > 0 && left >= 0 && top >= 0 && right <= width
                && bottom <= height && right - left >= 100 && bottom - top >= 32)) {
            complete(null);
            return;
        }
        float scale = (float) Math.min(2, 960 / Math.max(right - left, bottom - top));
        Bitmap image = Bitmap.createBitmap((int) Math.ceil((right - left) * scale),
                (int) Math.ceil((bottom - top) * scale), Bitmap.Config.ARGB_8888);
        float scaleX = (float) (view.getWidth() / width);
        float scaleY = (float) (view.getHeight() / height);
        if (presentation != null && Build.VERSION.SDK_INT >= 26) {
            int[] offset = new int[2];
            view.getLocationInWindow(offset);
            Rect area = new Rect(offset[0] + (int) Math.ceil(left * scaleX),
                    offset[1] + (int) Math.ceil(top * scaleY),
                    offset[0] + (int) Math.floor(right * scaleX),
                    offset[1] + (int) Math.floor(bottom * scaleY));
            try {
                PixelCopy.request(presentation.getWindow(), area, image, status -> {
                    if (status == PixelCopy.SUCCESS || finished) finishImage(image);
                    else drawImage(image, left, top, scale, scaleX, scaleY);
                }, ui);
                return;
            } catch (IllegalArgumentException unavailable) {
                // Fall back to drawing the verified portion of the WebView.
            }
        }
        drawImage(image, left, top, scale, scaleX, scaleY);
    }

    private void drawImage(Bitmap image, double left, double top, float scale, float scaleX, float scaleY) {
        try {
            image.eraseColor(Color.WHITE);
            Canvas canvas = new Canvas(image);
            canvas.scale(scale / scaleX, scale / scaleY);
            canvas.translate((float) -left * scaleX, (float) -top * scaleY);
            view.draw(canvas);
        } catch (RuntimeException unavailable) {
            image.recycle();
            complete(null);
            return;
        }
        finishImage(image);
    }

    private void finishImage(Bitmap image) {
        try {
            if (finished) return;
            if (!hasContent(image)) {
                retry();
                return;
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (image.compress(Bitmap.CompressFormat.JPEG, 76, bytes) && bytes.size() <= 220_000) {
                complete("data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP));
            } else {
                complete(null);
            }
        } finally {
            image.recycle();
        }
    }

    private static boolean hasContent(Bitmap image) {
        int background = image.getPixel(0, 0);
        for (int y = 0; y < image.getHeight(); y += 3) {
            for (int x = 0; x < image.getWidth(); x += 3) {
                if (image.getPixel(x, y) != background) return true;
            }
        }
        return false;
    }

    private void complete(String image) {
        if (finished) return;
        close();
        reply.accept("{\"type\":\"vigia-workspace-crop\",\"id\":" + JSONObject.quote(id)
                + ",\"image\":" + (image == null ? "null" : JSONObject.quote(image)) + "}");
    }

    void close() {
        if (finished) return;
        finished = true;
        ui.removeCallbacksAndMessages(this);
        if (view != null) {
            if (view.getParent() instanceof android.view.ViewGroup) {
                ((android.view.ViewGroup) view.getParent()).removeView(view);
            }
            view.destroy();
            view = null;
        }
        closeDisplay();
    }

    private void closeDisplay() {
        if (presentation != null) {
            presentation.dismiss();
            presentation = null;
        }
        if (display != null) {
            display.release();
            display = null;
        }
        if (imageReader != null) {
            imageReader.close();
            imageReader = null;
        }
    }
}
