package app.vigia.android;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONException;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class MarcajeAccess {
    private static final String ALIAS = "VigiaMarcajeAccess";
    private final SharedPreferences storage;

    MarcajeAccess(Context context) {
        storage = context.getSharedPreferences("marcaje-access", Context.MODE_PRIVATE);
    }

    boolean hasAccess() {
        return storage.contains("encrypted") && storage.contains("iv");
    }

    void save(String code, String pin) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        JSONArray values = new JSONArray().put(code).put(pin);
        byte[] encrypted = cipher.doFinal(values.toString().getBytes(StandardCharsets.UTF_8));
        if (!storage.edit()
                .putString("encrypted", Base64.encodeToString(encrypted, Base64.NO_WRAP))
                .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
                .commit()) {
            throw new GeneralSecurityException("No se pudo guardar el acceso");
        }
    }

    JSONArray read() throws GeneralSecurityException, JSONException {
        String encrypted = storage.getString("encrypted", null);
        String iv = storage.getString("iv", null);
        if (encrypted == null || iv == null) return null;
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(false),
                new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
        JSONArray values = new JSONArray(new String(
                cipher.doFinal(Base64.decode(encrypted, Base64.NO_WRAP)), StandardCharsets.UTF_8));
        String code = values.getString(0);
        String pin = values.getString(1);
        if (!code.matches("[A-Z0-9-]{1,16}") || !pin.matches("[0-9]{4,8}")) {
            throw new GeneralSecurityException("Acceso inválido");
        }
        return values;
    }

    void clear() {
        storage.edit().clear().apply();
    }

    private static SecretKey key(boolean create) throws GeneralSecurityException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        try {
            store.load(null);
        } catch (java.io.IOException failure) {
            throw new GeneralSecurityException(failure);
        }
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        if (!create) throw new GeneralSecurityException("Clave de acceso no disponible");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec.Builder parameters = new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(true);
        if (Build.VERSION.SDK_INT >= 30) {
            parameters.setUserAuthenticationParameters(45,
                    KeyProperties.AUTH_BIOMETRIC_STRONG | KeyProperties.AUTH_DEVICE_CREDENTIAL);
        } else {
            parameters.setUserAuthenticationValidityDurationSeconds(45);
        }
        generator.init(parameters.build());
        return generator.generateKey();
    }
}
