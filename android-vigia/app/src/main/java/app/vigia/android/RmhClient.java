package app.vigia.android;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Properties;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

final class RmhClient {
    private static final String DRIVER_CLASS = "net.sourceforge.jtds.jdbc.Driver";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private static final String SQL_DETECT_STORE =
            "SELECT ID, ISNULL(Name, '') AS Name, ISNULL(StoreCode, '') AS StoreCode, "
            + "ISNULL(City, '') AS City FROM Store "
            + "WHERE ID = (SELECT TOP 1 StoreID FROM Configuration)";

    private static final String SQL_INSERT_HOLD =
            "INSERT INTO TransactionHold (StoreID, TransactionType, HoldComment, PriceLevel, "
            + "DiscountMethod, Taxable, TransactionTime, BatchNumber, CustomerID) "
            + "SELECT (SELECT TOP 1 StoreID FROM Configuration), 1, ?, 0, 2, 1, GETDATE(), "
            + "(SELECT ISNULL(MAX(BatchNumber), 0) FROM Batch), 0";

    private static final String SQL_FIND_ITEM =
            "SELECT TOP 1 i.ID, ISNULL(i.Description, '') AS Description, "
            + "ISNULL(i.Taxable, 1) AS Taxable "
            + "FROM Item i LEFT JOIN Alias a ON a.ItemID = i.ID "
            + "WHERE i.ItemLookupCode = ? OR a.Alias = ? "
            + "ORDER BY CASE WHEN i.ItemLookupCode = ? THEN 0 ELSE 1 END";

    private static final String SQL_INSERT_HOLD_ENTRY =
            "INSERT INTO TransactionHoldEntry (TransactionHoldID, Description, QuantityPurchased, "
            + "QuantityReserved, Price, FullPrice, PriceSource, Taxable, ItemID) "
            + "VALUES (?, ?, ?, 0, ?, ?, 1, ?, ?)";

    private RmhClient() {
    }

    static void detectStore(RmhAccess access, String id, Consumer<String> reply) {
        EXECUTOR.execute(() -> {
            JSONObject out = new JSONObject();
            try {
                out.put("type", "vigia-rmh-store");
                out.put("id", id);
                RmhAccess.Config config = access.read();
                if (config == null) {
                    out.put("store", JSONObject.NULL);
                    out.put("error", "RMH no está configurado en este teléfono.");
                    reply.accept(out.toString());
                    return;
                }
                try (Connection conn = openConnection(config);
                     PreparedStatement ps = conn.prepareStatement(SQL_DETECT_STORE);
                     ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        JSONObject store = new JSONObject();
                        store.put("id", rs.getInt("ID"));
                        store.put("storeCode", rs.getString("StoreCode").trim());
                        store.put("name", rs.getString("Name").trim());
                        store.put("city", rs.getString("City").trim());
                        out.put("store", store);
                    } else {
                        out.put("store", JSONObject.NULL);
                        out.put("error", "No se encontró la tienda en Configuration/Store.");
                    }
                }
            } catch (Exception e) {
                safePutError(out, e);
            }
            reply.accept(out.toString());
        });
    }

    static void createTransactionHold(
            RmhAccess access, String id, JSONObject payload, Consumer<String> reply) {
        EXECUTOR.execute(() -> {
            JSONObject out = new JSONObject();
            try {
                out.put("type", "vigia-rmh-hold");
                out.put("id", id);

                RmhAccess.Config config = access.read();
                if (config == null) {
                    out.put("error", "RMH no está configurado en este teléfono.");
                    reply.accept(out.toString());
                    return;
                }

                JSONArray lines = payload.optJSONArray("lines");
                if (lines == null || lines.length() == 0) {
                    out.put("error", "El lote no contiene productos para enviar.");
                    reply.accept(out.toString());
                    return;
                }

                String comment = payload.optString("comment", "VIGIA-OFFLINE");
                if (comment.length() > 250) comment = comment.substring(0, 250);

                try (Connection conn = openConnection(config)) {
                    conn.setAutoCommit(false);
                    try {
                        String detectedStoreCode = payload.optString("storeCode", "");
                        try (PreparedStatement psStore = conn.prepareStatement(SQL_DETECT_STORE);
                             ResultSet rsStore = psStore.executeQuery()) {
                            if (rsStore.next()) {
                                String code = rsStore.getString("StoreCode").trim();
                                if (!code.isEmpty()) detectedStoreCode = code;
                            }
                        }

                        long holdId;
                        try (PreparedStatement psHold = conn.prepareStatement(SQL_INSERT_HOLD)) {
                            psHold.setString(1, comment);
                            int inserted = psHold.executeUpdate();
                            if (inserted != 1) {
                                throw new SQLException("RMH no creó el encabezado TransactionHold.");
                            }
                        }
                        try (Statement st = conn.createStatement();
                             ResultSet rsId = st.executeQuery("SELECT CAST(SCOPE_IDENTITY() AS BIGINT)")) {
                            if (!rsId.next() || rsId.getLong(1) <= 0) {
                                throw new SQLException("RMH no devolvió el ID de la venta en espera.");
                            }
                            holdId = rsId.getLong(1);
                        }

                        try (PreparedStatement psFind = conn.prepareStatement(SQL_FIND_ITEM);
                             PreparedStatement psEntry = conn.prepareStatement(SQL_INSERT_HOLD_ENTRY)) {
                            for (int i = 0; i < lines.length(); i++) {
                                JSONObject line = lines.getJSONObject(i);
                                String barcode = line.optString("barcode", "").trim();
                                if (barcode.isEmpty()) {
                                    throw new SQLException("Una línea del lote no tiene código de barras.");
                                }
                                double qty = line.optDouble("quantity", 0);
                                if (qty <= 0) continue;

                                long unitCents = line.optLong("unitCents", 0);
                                BigDecimal price = BigDecimal.valueOf(unitCents)
                                        .divide(BigDecimal.valueOf(100), 4, RoundingMode.HALF_UP);

                                int itemId;
                                String description;
                                int taxable;
                                psFind.setString(1, barcode);
                                psFind.setString(2, barcode);
                                psFind.setString(3, barcode);
                                try (ResultSet rsItem = psFind.executeQuery()) {
                                    if (!rsItem.next()) {
                                        throw new SQLException(
                                                "Producto no encontrado en RMH: " + barcode);
                                    }
                                    itemId = rsItem.getInt("ID");
                                    description = rsItem.getString("Description").trim();
                                    taxable = rsItem.getInt("Taxable");
                                }
                                if (description.isEmpty()) {
                                    description = line.optString("name", barcode).trim();
                                }
                                if (description.length() > 30) {
                                    description = description.substring(0, 30);
                                }

                                psEntry.setLong(1, holdId);
                                psEntry.setString(2, description);
                                psEntry.setDouble(3, qty);
                                psEntry.setBigDecimal(4, price);
                                psEntry.setBigDecimal(5, price);
                                psEntry.setInt(6, taxable);
                                psEntry.setInt(7, itemId);
                                psEntry.executeUpdate();
                            }
                        }

                        conn.commit();
                        out.put("holdId", Long.toString(holdId));
                        if (!detectedStoreCode.isEmpty()) {
                            out.put("storeCode", detectedStoreCode);
                        }
                    } catch (Exception txErr) {
                        try {
                            conn.rollback();
                        } catch (SQLException ignored) {
                            // Keep original transaction error.
                        }
                        throw txErr;
                    }
                }
            } catch (Exception e) {
                safePutError(out, e);
            }
            reply.accept(out.toString());
        });
    }

    private static Connection openConnection(RmhAccess.Config config)
            throws ClassNotFoundException, SQLException {
        Class.forName(DRIVER_CLASS);
        String url = "jdbc:jtds:sqlserver://" + config.host + ":" + config.port + "/" + config.database
                + ";loginTimeout=8;socketTimeout=15";
        Properties props = new Properties();
        props.setProperty("user", config.username);
        props.setProperty("password", config.password);
        DriverManager.setLoginTimeout(8);
        return DriverManager.getConnection(url, props);
    }

    private static void safePutError(JSONObject out, Exception e) {
        String msg = e.getMessage();
        if (msg == null || msg.trim().isEmpty()) {
            msg = "No se pudo conectar con RMH por el Wi-Fi de la tienda.";
        }
        try {
            out.put("error", msg.length() > 240 ? msg.substring(0, 240) : msg);
        } catch (JSONException ignored) {
            // Best-effort error serialization.
        }
    }
}
