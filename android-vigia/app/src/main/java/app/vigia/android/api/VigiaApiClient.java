package app.vigia.android.api;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.concurrent.TimeUnit;

import okhttp3.HttpUrl;
import okhttp3.Interceptor;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import retrofit2.Retrofit;
import retrofit2.converter.gson.GsonConverterFactory;

public class VigiaApiClient {

    private static final long CONNECT_TIMEOUT_SECONDS = 6L;
    private static final long READ_TIMEOUT_SECONDS = 10L;

    private final VigiaApiService service;
    private final TokenStore tokenStore;
    private final String baseUrl;

    public VigiaApiClient(Context context, String rawBaseUrl) {
        this.baseUrl = validateHttpsBaseUrl(rawBaseUrl);
        this.tokenStore = new TokenStore(context.getApplicationContext());

        OkHttpClient okHttpClient = new OkHttpClient.Builder()
                .connectTimeout(CONNECT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .readTimeout(READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .writeTimeout(READ_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                .addInterceptor(new AuthInterceptor(tokenStore))
                .build();

        Retrofit retrofit = new Retrofit.Builder()
                .baseUrl(this.baseUrl)
                .client(okHttpClient)
                .addConverterFactory(GsonConverterFactory.create())
                .build();

        this.service = retrofit.create(VigiaApiService.class);
    }

    public static String validateHttpsBaseUrl(String rawBaseUrl) {
        if (rawBaseUrl == null || rawBaseUrl.trim().isEmpty()) {
            throw new IllegalArgumentException("La URL base de la API es obligatoria.");
        }
        String trimmed = rawBaseUrl.trim();
        if (!trimmed.toLowerCase().startsWith("https://")) {
            throw new IllegalArgumentException("Solo se permiten conexiones HTTPS (https://) hacia la API de Vigía.");
        }
        if (!trimmed.endsWith("/")) {
            trimmed = trimmed + "/";
        }
        HttpUrl parsed = HttpUrl.parse(trimmed);
        if (parsed == null || !"https".equalsIgnoreCase(parsed.scheme())) {
            throw new IllegalArgumentException("URL base HTTPS inválida: " + rawBaseUrl);
        }
        return parsed.toString();
    }

    public VigiaApiService service() {
        return service;
    }

    public TokenStore tokenStore() {
        return tokenStore;
    }

    public String getBaseUrl() {
        return baseUrl;
    }

    public void saveToken(String token) {
        tokenStore.saveToken(token);
    }

    public String getToken() {
        return tokenStore.getToken();
    }

    public void clearToken() {
        tokenStore.clearToken();
    }

    private static final class AuthInterceptor implements Interceptor {
        private final TokenStore tokenStore;

        AuthInterceptor(TokenStore tokenStore) {
            this.tokenStore = tokenStore;
        }

        @Override
        public Response intercept(Chain chain) throws IOException {
            Request original = chain.request();
            String token = tokenStore.getToken();
            Request.Builder builder = original.newBuilder()
                    .header("Accept", "application/json");
            if (token != null && !token.trim().isEmpty()) {
                builder.header("Authorization", "Bearer " + token.trim());
            }
            return chain.proceed(builder.build());
        }
    }

    public static final class TokenStore {
        private static final String PREFS_FILE = "vigia_api_secure_prefs";
        private static final String KEY_JWT_TOKEN = "jwt_token";

        private final SharedPreferences encryptedPrefs;

        public TokenStore(Context context) {
            try {
                MasterKey masterKey = new MasterKey.Builder(context)
                        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                        .build();

                this.encryptedPrefs = EncryptedSharedPreferences.create(
                        context,
                        PREFS_FILE,
                        masterKey,
                        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
                );
            } catch (GeneralSecurityException | IOException e) {
                throw new IllegalStateException("No se pudo inicializar el almacenamiento cifrado del token JWT.", e);
            }
        }

        public void saveToken(String token) {
            encryptedPrefs.edit().putString(KEY_JWT_TOKEN, token).apply();
        }

        public String getToken() {
            return encryptedPrefs.getString(KEY_JWT_TOKEN, null);
        }

        public void clearToken() {
            encryptedPrefs.edit().remove(KEY_JWT_TOKEN).apply();
        }

        public boolean hasToken() {
            String token = getToken();
            return token != null && !token.trim().isEmpty();
        }
    }
}
