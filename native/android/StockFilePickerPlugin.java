package com.husam.stock;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.print.PrintJob;
import android.webkit.WebView;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import androidx.activity.result.ActivityResult;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.UUID;

@CapacitorPlugin(name = "StockFilePicker")
public class StockFilePickerPlugin extends Plugin {

    @PluginMethod
    public void printPdf(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("تعذر الوصول إلى نافذة التطبيق لطباعة PDF.");
            return;
        }
        String name = call.getString("name", "Stock-Report");
        boolean landscape = call.getBoolean("landscape", false);
        activity.runOnUiThread(() -> {
            try {
                PrintManager printManager = (PrintManager) activity.getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) throw new IllegalStateException("خدمة الطباعة غير متاحة على هذا الجهاز.");
                PrintAttributes.MediaSize mediaSize = landscape
                    ? PrintAttributes.MediaSize.ISO_A4.asLandscape()
                    : PrintAttributes.MediaSize.ISO_A4;
                WebView webView = getBridge() == null ? null : getBridge().getWebView();
                if (webView == null) throw new IllegalStateException("تعذر تجهيز صفحة التقرير للطباعة.");
                PrintAttributes attributes = new PrintAttributes.Builder()
                    .setMediaSize(mediaSize)
                    .setResolution(new PrintAttributes.Resolution("stock_pdf", "Stock PDF", 300, 300))
                    .setMinMargins(new PrintAttributes.Margins(180, 180, 180, 180))
                    .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                    .build();
                PrintJob job = printManager.print(name, webView.createPrintDocumentAdapter(name), attributes);
                if (job == null) throw new IllegalStateException("لم يتمكن Android من بدء مهمة PDF. تحقق من خدمة الطباعة.");
                JSObject result = new JSObject();
                result.put("started", true);
                result.put("jobId", job.getId().toString());
                call.resolve(result);
            } catch (Exception e) {
                call.reject(e.getMessage() == null ? "تعذر فتح نافذة تصدير PDF." : e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void pickExcelFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.ms-excel",
            "text/csv",
            "application/csv"
        });
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        addLastLocation(intent);
        startActivityForResult(call, intent, "filePickerResult");
    }


    @PluginMethod
    public void prepareExcelFile(PluginCall call) {
        String base64 = call.getString("base64", "");
        if (base64.isEmpty()) {
            call.reject("لم يتم تجهيز بيانات ملف Excel.");
            return;
        }
        if (base64.length() > 36 * 1024 * 1024) {
            call.reject("حجم ملف Excel يتجاوز 25 ميجابايت.");
            return;
        }
        File tempFile = null;
        try {
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            if (bytes.length == 0) throw new IllegalArgumentException("ملف Excel فارغ.");
            if (bytes.length > 25 * 1024 * 1024) throw new IllegalArgumentException("حجم ملف Excel يتجاوز 25 ميجابايت.");
            File directory = new File(getContext().getCacheDir(), "stock-excel-export");
            if (!directory.exists() && !directory.mkdirs()) {
                throw new IllegalStateException("تعذر إنشاء مساحة مؤقتة لملف Excel.");
            }
            String token = UUID.randomUUID().toString() + ".xlsx";
            tempFile = new File(directory, token);
            try (FileOutputStream output = new FileOutputStream(tempFile)) {
                output.write(bytes);
                output.flush();
                output.getFD().sync();
            }
            JSObject result = new JSObject();
            result.put("fileToken", token);
            result.put("size", bytes.length);
            call.resolve(result);
        } catch (Exception e) {
            if (tempFile != null && tempFile.exists()) tempFile.delete();
            call.reject(e.getMessage() == null ? "تعذر تجهيز ملف Excel." : e.getMessage(), e);
        }
    }

    @PluginMethod
    public void saveExcelFile(PluginCall call) {
        String name = call.getString("name", "Stock-Inventory.xlsx");
        String token = call.getString("fileToken", "");
        File prepared = getPreparedExcelFile(token);
        if (prepared == null || !prepared.isFile() || prepared.length() == 0) {
            call.reject("ملف Excel المؤقت غير موجود أو فارغ. أعد تجهيز الملف.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        addLastLocation(intent);
        startActivityForResult(call, intent, "saveExcelResult");
    }

    @PluginMethod
    public void discardPreparedExcel(PluginCall call) {
        String token = call.getString("fileToken", "");
        File prepared = getPreparedExcelFile(token);
        boolean deleted = prepared == null || !prepared.exists() || prepared.delete();
        JSObject result = new JSObject();
        result.put("deleted", deleted);
        call.resolve(result);
    }

    private void addLastLocation(Intent intent) {
        String saved = getContext().getSharedPreferences("stock_file_picker", Context.MODE_PRIVATE).getString("last_uri", null);
        if (saved != null && !saved.isEmpty()) {
            try { intent.putExtra("android.provider.extra.INITIAL_URI", Uri.parse(saved)); } catch (Exception ignored) {}
        }
    }

    private void rememberLocation(Uri uri, Intent data) {
        if (uri == null) return;
        try {
            int flags = data == null ? 0 : data.getFlags();
            int persistable = flags & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (persistable != 0) getContext().getContentResolver().takePersistableUriPermission(uri, persistable);
        } catch (Exception ignored) {}
        getContext().getSharedPreferences("stock_file_picker", Context.MODE_PRIVATE).edit().putString("last_uri", uri.toString()).apply();
    }

    private File getPreparedExcelFile(String token) {
        if (token == null || !token.matches("[a-fA-F0-9-]{36}\\.xlsx")) return null;
        try {
            File directory = new File(getContext().getCacheDir(), "stock-excel-export").getCanonicalFile();
            File candidate = new File(directory, token).getCanonicalFile();
            return candidate.getParentFile().equals(directory) ? candidate : null;
        } catch (Exception e) {
            return null;
        }
    }

    @ActivityCallback
    private void saveExcelResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String token = call.getString("fileToken", "");
        File prepared = getPreparedExcelFile(token);
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            if (prepared != null && prepared.exists()) prepared.delete();
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }
        Uri uri = result.getData().getData();
        rememberLocation(uri, result.getData());
        try {
            if (prepared == null || !prepared.isFile() || prepared.length() == 0) {
                throw new IllegalStateException("ملف Excel المؤقت غير موجود أو فارغ.");
            }
            try (InputStream input = new FileInputStream(prepared);
                 OutputStream output = getContext().getContentResolver().openOutputStream(uri, "w")) {
                if (output == null) throw new IllegalStateException("تعذر إنشاء ملف Excel في الموقع المحدد.");
                byte[] buffer = new byte[16 * 1024];
                int count;
                long total = 0;
                while ((count = input.read(buffer)) != -1) {
                    total += count;
                    output.write(buffer, 0, count);
                }
                output.flush();
                if (total != prepared.length() || total == 0) {
                    throw new IllegalStateException("لم تكتمل كتابة ملف Excel.");
                }
            }
            JSObject saved = new JSObject();
            saved.put("saved", true);
            saved.put("size", prepared.length());
            saved.put("name", getDisplayName(uri));
            call.resolve(saved);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "تعذر حفظ ملف Excel." : e.getMessage(), e);
        } finally {
            if (prepared != null && prepared.exists()) prepared.delete();
        }
    }

    @ActivityCallback
    private void filePickerResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }
        Uri uri = result.getData().getData();
        rememberLocation(uri, result.getData());
        try (InputStream input = getContext().getContentResolver().openInputStream(uri);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            if (input == null) throw new IllegalStateException("تعذرت قراءة الملف المختار.");
            byte[] buffer = new byte[8192];
            int count;
            int total = 0;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > 15 * 1024 * 1024) throw new IllegalArgumentException("حجم الملف يتجاوز 15 ميجابايت.");
                output.write(buffer, 0, count);
            }
            JSObject data = new JSObject();
            data.put("name", getDisplayName(uri));
            data.put("size", total);
            data.put("base64", Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP));
            call.resolve(data);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "تعذرت قراءة الملف من الجهاز." : e.getMessage(), e);
        }
    }

    private String getDisplayName(Uri uri) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) {}
        String name = uri.getLastPathSegment();
        return name == null ? "excel-file" : name;
    }
}
