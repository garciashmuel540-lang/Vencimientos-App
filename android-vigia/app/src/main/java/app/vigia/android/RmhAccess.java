package app.vigia.android;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputFilter;
import android.text.InputType;
import android.util.Base64;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.function.Consumer;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class RmhAccess {
    static final class Config {
        final String host;
        final int port;
        final String database;
        final String username;
        final String password;

        Config(String host, int port, String database, String username, String password) {
            this.host = host;
            this.port = port;
            this.database = database;
            this.username = username;
            this.password = password;
        }
    }

    private static final String PREFS = "vigia_rmh_access";
    private static final String KEY_BLOB = "config_gcm";
    private static final String KEY_ALIAS = "vigia_rmh_aes_key";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int TAG_BITS = 128;

    private final SharedPreferences prefs;

    RmhAccess(Context context) {
        this.prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    boolean hasConfig() {
        return prefs.contains(KEY_BLOB);
    }

    void clear() {
        prefs.edit().remove(KEY_BLOB).apply();
    }

    void save(Config config) throws GeneralSecurityException, JSONException {
        JSONObject json = new JSONObject();
        json.put("host", config.host);
        json.put("port", config.port);
        json.put("database", config.database);
        json.put("username", config.username);
        json.put("password", config.password);
        byte[] plaintext = json.toString().getBytes(StandardCharsets.UTF_8);

        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] iv = cipher.getIV();
        byte[] encrypted = cipher.doFinal(plaintext);

        byte[] combined = new byte[1 + iv.length + encrypted.length];
        combined[0] = (byte) iv.length;
        System.arraycopy(iv, 0, combined, 1, iv.length);
        System.arraycopy(encrypted, 0, combined, 1 + iv.length, encrypted.length);
        prefs.edit().putString(KEY_BLOB, Base64.encodeToString(combined, Base64.NO_WRAP)).apply();
    }

    Config read() throws GeneralSecurityException, JSONException {
        String encoded = prefs.getString(KEY_BLOB, null);
        if (encoded == null || encoded.isEmpty()) return null;
        byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
        if (combined.length < 2) throw new GeneralSecurityException("Invalid stored RMH config.");
        int ivLen = combined[0] & 0xFF;
        if (ivLen <= 0 || combined.length <= 1 + ivLen) {
            throw new GeneralSecurityException("Invalid stored RMH IV.");
        }
        byte[] iv = new byte[ivLen];
        byte[] encrypted = new byte[combined.length - 1 - ivLen];
        System.arraycopy(combined, 1, iv, 0, ivLen);
        System.arraycopy(combined, 1 + ivLen, encrypted, 0, encrypted.length);

        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(TAG_BITS, iv));
        String plain = new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
        JSONObject json = new JSONObject(plain);
        return new Config(
                json.getString("host"),
                json.optInt("port", 1433),
                json.getString("database"),
                json.getString("username"),
                json.getString("password"));
    }

    private SecretKey getOrCreateKey() throws GeneralSecurityException {
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(KEY_ALIAS)) {
                return (SecretKey) ks.getKey(KEY_ALIAS, null);
            }
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build());
            return kg.generateKey();
        } catch (java.io.IOException e) {
            throw new GeneralSecurityException("Could not load AndroidKeyStore.", e);
        }
    }

    void showConfigDialog(Activity activity, Consumer<Boolean> onDone) {
        int pad = Math.round(20 * activity.getResources().getDisplayMetrics().density);
        LinearLayout form = new LinearLayout(activity);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(pad, Math.round(8 * activity.getResources().getDisplayMetrics().density), pad, 0);

        EditText host = new EditText(activity);
        host.setHint("IP o servidor SQL (ej. 192.168.1.10)");
        host.setSingleLine(true);
        host.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        host.setFilters(new InputFilter[]{new InputFilter.LengthFilter(128)});

        EditText port = new EditText(activity);
        port.setHint("Puerto (por defecto 1433)");
        port.setSingleLine(true);
        port.setInputType(InputType.TYPE_CLASS_NUMBER);
        port.setFilters(new InputFilter[]{new InputFilter.LengthFilter(5)});
        port.setText("1433");

        EditText database = new EditText(activity);
        database.setHint("Base de datos RMH");
        database.setSingleLine(true);
        database.setInputType(InputType.TYPE_CLASS_TEXT);
        database.setFilters(new InputFilter[]{new InputFilter.LengthFilter(64)});

        EditText username = new EditText(activity);
        username.setHint("Usuario SQL");
        username.setSingleLine(true);
        username.setInputType(InputType.TYPE_CLASS_TEXT);
        username.setFilters(new InputFilter[]{new InputFilter.LengthFilter(64)});

        EditText password = new EditText(activity);
        password.setHint("Contraseña SQL");
        password.setSingleLine(true);
        password.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        password.setFilters(new InputFilter[]{new InputFilter.LengthFilter(128)});

        try {
            Config existing = read();
            if (existing != null) {
                host.setText(existing.host);
                port.setText(String.valueOf(existing.port));
                database.setText(existing.database);
                username.setText(existing.username);
            }
        } catch (GeneralSecurityException | JSONException ignored) {
            // Allow overwriting unreadable config.
        }

        form.addView(host);
        form.addView(port);
        form.addView(database);
        form.addView(username);
        form.addView(password);

        AlertDialog.Builder builder = new AlertDialog.Builder(activity)
                .setTitle("Conexión RMH (Wi-Fi tienda)")
                .setMessage("Los datos se guardan cifrados en este Android y no se suben a la nube.")
                .setView(form)
                .setNegativeButton("Cancelar", (d, w) -> onDone.accept(hasConfig()))
                .setPositiveButton("Guardar", null);
        if (hasConfig()) {
            builder.setNeutralButton("Borrar", (d, w) -> {
                clear();
                Toast.makeText(activity, "Configuración RMH borrada.", Toast.LENGTH_SHORT).show();
                onDone.accept(false);
            });
        }

        AlertDialog dialog = builder.create();
        if (dialog.getWindow() != null) {
            dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(view -> {
            String h = host.getText().toString().trim();
            String pStr = port.getText().toString().trim();
            String db = database.getText().toString().trim();
            String u = username.getText().toString().trim();
            String pw = password.getText().toString();

            int p = 1433;
            if (!pStr.isEmpty()) {
                try {
                    p = Integer.parseInt(pStr);
                } catch (NumberFormatException ignored) {
                    port.setError("Puerto inválido");
                    return;
                }
            }
            if (h.isEmpty() || h.contains("/") || h.contains(";")) {
                host.setError("Ingresá la IP o nombre del servidor");
                return;
            }
            if (p < 1 || p > 65535) {
                port.setError("Puerto entre 1 y 65535");
                return;
            }
            if (db.isEmpty() || db.contains(";")) {
                database.setError("Ingresá el nombre de la base de datos");
                return;
            }
            if (u.isEmpty()) {
                username.setError("Ingresá el usuario SQL");
                return;
            }
            if (pw.isEmpty()) {
                password.setError("Ingresá la contraseña SQL");
                return;
            }

            password.setText("");
            try {
                save(new Config(h, p, db, u, pw));
                dialog.dismiss();
                Toast.makeText(activity, "Conexión RMH guardada.", Toast.LENGTH_SHORT).show();
                onDone.accept(true);
            } catch (GeneralSecurityException | JSONException failure) {
                Toast.makeText(activity, "No se pudo guardar la configuración cifrada.", Toast.LENGTH_LONG).show();
            }
        });
    }
}
