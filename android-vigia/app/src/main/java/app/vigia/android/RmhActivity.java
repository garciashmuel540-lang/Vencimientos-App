package app.vigia.android;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

import org.json.JSONObject;

public final class RmhActivity extends Activity {
    private RmhAccess rmhAccess;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri data = getIntent().getData();
        if (data == null || !"vigia-rmh".equals(data.getScheme())) {
            finish();
            return;
        }

        rmhAccess = new RmhAccess(this);
        rmhAccess.showConfigDialog(this, configured -> {
            if (!configured) {
                finish();
                return;
            }
            Toast.makeText(this, "Probando conexión con RMH…", Toast.LENGTH_SHORT).show();
            RmhClient.detectStore(rmhAccess, "config-test", raw -> runOnUiThread(() -> {
                try {
                    JSONObject msg = new JSONObject(raw);
                    String err = msg.optString("error", "");
                    JSONObject store = msg.optJSONObject("store");
                    if (!err.isEmpty()) {
                        Toast.makeText(this, "Error RMH: " + err, Toast.LENGTH_LONG).show();
                    } else if (store != null) {
                        String name = store.optString("name", "");
                        String code = store.optString("storeCode", "");
                        Toast.makeText(
                                this,
                                "Conectado a RMH: " + (name.isEmpty() ? code : name) + " (" + code + ")",
                                Toast.LENGTH_LONG).show();
                    } else {
                        Toast.makeText(this, "No se encontró la tienda en RMH.", Toast.LENGTH_LONG).show();
                    }
                } catch (Exception ignored) {
                    Toast.makeText(this, "Guardado. No se pudo leer la respuesta de RMH.", Toast.LENGTH_LONG).show();
                }
                finish();
            }));
        });
    }
}
