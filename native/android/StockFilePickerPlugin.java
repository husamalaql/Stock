package com.husam.stock;

import android.app.Activity;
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
import java.io.InputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "StockFilePicker")
public class StockFilePickerPlugin extends Plugin {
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
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivityForResult(call, intent, "filePickerResult");
    }


    @PluginMethod
    public void saveExcelFile(PluginCall call) {
        String name = call.getString("name", "Stock-Inventory.xlsx");
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        intent.putExtra(Intent.EXTRA_TITLE, name);
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        startActivityForResult(call, intent, "saveExcelResult");
    }

    @ActivityCallback
    private void saveExcelResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            JSObject cancelled = new JSObject();
            cancelled.put("cancelled", true);
            call.resolve(cancelled);
            return;
        }
        Uri uri = result.getData().getData();
        try (OutputStream output = getContext().getContentResolver().openOutputStream(uri, "w")) {
            if (output == null) throw new IllegalStateException("تعذر إنشاء ملف Excel في الموقع المحدد.");
            String base64 = call.getString("base64", "");
            if (base64.isEmpty()) throw new IllegalArgumentException("ملف Excel فارغ.");
            byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
            if (bytes.length > 25 * 1024 * 1024) throw new IllegalArgumentException("حجم ملف Excel يتجاوز 25 ميجابايت.");
            output.write(bytes);
            output.flush();
            JSObject saved = new JSObject();
            saved.put("saved", true);
            saved.put("name", getDisplayName(uri));
            call.resolve(saved);
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "تعذر حفظ ملف Excel." : e.getMessage(), e);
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
