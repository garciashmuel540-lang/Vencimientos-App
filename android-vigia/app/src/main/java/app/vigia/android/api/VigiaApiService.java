package app.vigia.android.api;

import com.google.gson.JsonElement;
import com.google.gson.annotations.SerializedName;

import java.util.List;

import retrofit2.Call;
import retrofit2.http.Body;
import retrofit2.http.GET;
import retrofit2.http.Path;
import retrofit2.http.Query;

public interface VigiaApiService {

    @retrofit2.http.POST("api/v1/auth/login")
    Call<LoginResponse> login(@Body LoginRequest request);

    @GET("api/v1/store")
    Call<StoreInfo> getStore();

    @GET("api/v1/items/search")
    Call<List<ItemSummary>> searchItems(
            @Query("q") String query,
            @Query("limit") Integer limit
    );

    @GET("api/v1/items/{code}")
    Call<ItemDetail> getItemByCode(@Path("code") String code);

    @GET("api/v1/holds")
    Call<List<HoldSummary>> getHolds(
            @Query("status") String status,
            @Query("limit") Integer limit
    );

    @GET("api/v1/holds/{id}")
    Call<HoldDetail> getHoldDetail(@Path("id") String id);

    class LoginRequest {
        @SerializedName("username")
        public final String username;

        @SerializedName("password")
        public final String password;

        public LoginRequest(String username, String password) {
            this.username = username;
            this.password = password;
        }
    }

    class LoginResponse {
        @SerializedName("token")
        public String token;

        @SerializedName("tokenType")
        public String tokenType;

        @SerializedName("expiresAt")
        public String expiresAt;

        @SerializedName("user")
        public String user;
    }

    class StoreInfo {
        @SerializedName("id")
        public String id;

        @SerializedName("name")
        public String name;

        @SerializedName("code")
        public String code;

        @SerializedName("extra")
        public JsonElement extra;
    }

    class ItemSummary {
        @SerializedName("id")
        public String id;

        @SerializedName("itemLookupCode")
        public String itemLookupCode;

        @SerializedName("description")
        public String description;

        @SerializedName("price")
        public Double price;

        @SerializedName("quantity")
        public Double quantity;
    }

    class ItemDetail {
        @SerializedName("id")
        public String id;

        @SerializedName("itemLookupCode")
        public String itemLookupCode;

        @SerializedName("description")
        public String description;

        @SerializedName("price")
        public Double price;

        @SerializedName("quantity")
        public Double quantity;

        @SerializedName("aliases")
        public List<String> aliases;

        @SerializedName("raw")
        public JsonElement raw;
    }

    class HoldSummary {
        @SerializedName("id")
        public String id;

        @SerializedName("reference")
        public String reference;

        @SerializedName("status")
        public String status;

        @SerializedName("createdAt")
        public String createdAt;

        @SerializedName("total")
        public Double total;
    }

    class HoldDetail {
        @SerializedName("id")
        public String id;

        @SerializedName("reference")
        public String reference;

        @SerializedName("status")
        public String status;

        @SerializedName("createdAt")
        public String createdAt;

        @SerializedName("total")
        public Double total;

        @SerializedName("entries")
        public List<HoldEntry> entries;
    }

    class HoldEntry {
        @SerializedName("id")
        public String id;

        @SerializedName("itemLookupCode")
        public String itemLookupCode;

        @SerializedName("description")
        public String description;

        @SerializedName("quantity")
        public Double quantity;

        @SerializedName("price")
        public Double price;
    }
}
