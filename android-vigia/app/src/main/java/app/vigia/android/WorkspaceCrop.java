package app.vigia.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Region;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.MotionEvent;
import android.view.PixelCopy;
import android.view.View;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.util.function.Predicate;

final class WorkspaceCrop {
    private static Predicate<String> sender;

    static void setSender(Predicate<String> next) { sender = next; }
    static void clearSender(Predicate<String> current) { if (sender == current) sender = null; }

    static void capture(Activity activity, WebView workspace, String id) {
        if (sender == null || workspace.getWidth() <= 0 || workspace.getHeight() <= 0) {
            error(activity, "No se pudo preparar el recorte. Volvé a abrirlo desde Sôm.");
            return;
        }
        Bitmap bitmap = Bitmap.createBitmap(workspace.getWidth(), workspace.getHeight(), Bitmap.Config.ARGB_8888);
        if (Build.VERSION.SDK_INT >= 26) {
            int[] location = new int[2];
            workspace.getLocationInWindow(location);
            Rect area = new Rect(location[0], location[1],
                    location[0] + workspace.getWidth(), location[1] + workspace.getHeight());
            try {
                PixelCopy.request(activity.getWindow(), area, bitmap, result -> {
                    if (result == PixelCopy.SUCCESS && !activity.isFinishing() && !activity.isDestroyed()) {
                        review(activity, bitmap, id);
                    } else {
                        bitmap.recycle();
                        if (!activity.isFinishing()) error(activity, "No se pudo capturar la vista de Workspace.");
                    }
                }, new Handler(Looper.getMainLooper()));
            } catch (IllegalArgumentException failure) {
                bitmap.recycle();
                error(activity, "No se pudo capturar la vista de Workspace.");
            }
        } else {
            workspace.draw(new Canvas(bitmap));
            review(activity, bitmap, id);
        }
    }

    private static void review(Activity activity, Bitmap bitmap, String id) {
        Selection view = new Selection(activity, bitmap);
        int height = Math.round(activity.getResources().getDisplayMetrics().heightPixels * .55f);
        view.setMinimumHeight(height);
        AlertDialog dialog = new AlertDialog.Builder(activity)
                .setTitle("Recorte de Workspace")
                .setMessage("Arrastrá sobre la parte que querés adjuntar a Sôm.")
                .setView(view)
                .setNegativeButton("Cancelar", null)
                .setPositiveButton("Adjuntar a Sôm", (popup, which) -> {
                    Rect region = view.pixels();
                    Bitmap crop = Bitmap.createBitmap(bitmap, region.left, region.top, region.width(), region.height());
                    float scale = Math.min(1f, 960f / Math.max(crop.getWidth(), crop.getHeight()));
                    Bitmap resized = Bitmap.createScaledBitmap(crop,
                            Math.max(1, Math.round(crop.getWidth() * scale)),
                            Math.max(1, Math.round(crop.getHeight() * scale)), true);
                    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                    boolean encoded = resized.compress(Bitmap.CompressFormat.JPEG, 72, bytes);
                    if (resized != crop) resized.recycle();
                    if (crop != bitmap) crop.recycle();
                    if (encoded && bytes.size() <= 220_000 && sender != null) {
                        String image = "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
                        String message = "{\"type\":\"vigia-workspace-crop\",\"id\":" + JSONObject.quote(id)
                                + ",\"image\":" + JSONObject.quote(image) + "}";
                        if (sender.test(message)) {
                            activity.finish();
                            return;
                        }
                    }
                    error(activity, "No se pudo adjuntar el recorte. Volvé a abrirlo desde Sôm.");
                }).create();
        dialog.setOnDismissListener(popup -> bitmap.recycle());
        dialog.show();
    }

    private static void error(Activity activity, String message) {
        Toast.makeText(activity, message, Toast.LENGTH_LONG).show();
    }

    private static final class Selection extends View {
        private final Bitmap image;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        private final RectF frame = new RectF();
        private final RectF region = new RectF(0, 0, 1, 1);
        private float startX, startY;

        Selection(Activity activity, Bitmap image) {
            super(activity);
            this.image = image;
            setContentDescription("Vista de Workspace para seleccionar el recorte");
        }

        @Override protected void onSizeChanged(int width, int height, int oldWidth, int oldHeight) {
            float scale = Math.min((float) width / image.getWidth(), (float) height / image.getHeight());
            float w = image.getWidth() * scale, h = image.getHeight() * scale;
            frame.set((width - w) / 2, (height - h) / 2, (width + w) / 2, (height + h) / 2);
        }

        @Override protected void onDraw(Canvas canvas) {
            canvas.drawBitmap(image, null, frame, paint);
            RectF box = new RectF(frame.left + region.left * frame.width(), frame.top + region.top * frame.height(),
                    frame.left + region.right * frame.width(), frame.top + region.bottom * frame.height());
            int clip = canvas.save();
            canvas.clipRect(box, Region.Op.DIFFERENCE);
            canvas.drawColor(0x88000000);
            canvas.restoreToCount(clip);
            paint.setColor(Color.WHITE);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(3);
            canvas.drawRect(box, paint);
            paint.setStyle(Paint.Style.FILL);
        }

        @Override public boolean onTouchEvent(MotionEvent event) {
            if (frame.isEmpty()) return false;
            float x = unit((event.getX() - frame.left) / frame.width());
            float y = unit((event.getY() - frame.top) / frame.height());
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN: startX = x; startY = y; return true;
                case MotionEvent.ACTION_MOVE:
                case MotionEvent.ACTION_UP:
                    if (Math.abs(x - startX) >= .025f && Math.abs(y - startY) >= .025f) {
                        region.set(Math.min(x, startX), Math.min(y, startY), Math.max(x, startX), Math.max(y, startY));
                        invalidate();
                    }
                    if (event.getActionMasked() == MotionEvent.ACTION_UP) performClick();
                    return true;
                default: return true;
            }
        }

        @Override public boolean performClick() { super.performClick(); return true; }

        Rect pixels() {
            return new Rect(Math.round(region.left * image.getWidth()), Math.round(region.top * image.getHeight()),
                    Math.round(region.right * image.getWidth()), Math.round(region.bottom * image.getHeight()));
        }

        private static float unit(float value) { return Math.max(0, Math.min(1, value)); }
    }
}
