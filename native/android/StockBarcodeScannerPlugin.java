package com.husam.stock;

import android.Manifest;
import android.app.Dialog;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.util.TypedValue;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;

import androidx.camera.camera2.interop.Camera2Interop;
import android.hardware.camera2.CaptureRequest;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.FocusMeteringAction;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.common.InputImage;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(
    name = "StockBarcodeScanner",
    permissions = {@Permission(alias = "camera", strings = {Manifest.permission.CAMERA})}
)
public class StockBarcodeScannerPlugin extends Plugin {
    private Dialog dialog;
    private ProcessCameraProvider cameraProvider;
    private Camera camera;
    private ExecutorService analysisExecutor;
    private BarcodeScanner scanner;
    private boolean scanDelivered = false;

    @PluginMethod
    public void startScanner(PluginCall call) {
        if (getPermissionState("camera") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "cameraPermissionResult");
            return;
        }
        openScanner(call);
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void cameraPermissionResult(PluginCall call) {
        if (getPermissionState("camera") == com.getcapacitor.PermissionState.GRANTED) {
            openScanner(call);
        } else {
            call.reject("لم يتم منح إذن الكاميرا.");
        }
    }

    private void openScanner(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                if (dialog != null && dialog.isShowing()) dialog.dismiss();
                scanDelivered = false;
                analysisExecutor = Executors.newSingleThreadExecutor();
                BarcodeScannerOptions options = new BarcodeScannerOptions.Builder()
                    .setBarcodeFormats(
                        Barcode.FORMAT_EAN_13, Barcode.FORMAT_EAN_8,
                        Barcode.FORMAT_UPC_A, Barcode.FORMAT_UPC_E,
                        Barcode.FORMAT_CODE_128, Barcode.FORMAT_CODE_39,
                        Barcode.FORMAT_ITF
                    ).build();
                scanner = BarcodeScanning.getClient(options);

                LinearLayout root = new LinearLayout(getContext());
                root.setOrientation(LinearLayout.VERTICAL);
                GradientDrawable panelBackground = new GradientDrawable();
                panelBackground.setColor(0xFF101827);
                panelBackground.setCornerRadius(dp(22));
                root.setBackground(panelBackground);
                root.setClipToOutline(true);
                root.setPadding(dp(8), dp(7), dp(8), dp(8));

                LinearLayout header = new LinearLayout(getContext());
                header.setGravity(Gravity.CENTER_VERTICAL | Gravity.END);
                header.setOrientation(LinearLayout.HORIZONTAL);

                TextView flash = scannerIconButton("⚡", "تشغيل أو إيقاف الفلاش");
                TextView close = scannerIconButton("×", "إغلاق الكاميرا");
                header.addView(flash, new LinearLayout.LayoutParams(dp(44), dp(40)));
                LinearLayout.LayoutParams closeParams = new LinearLayout.LayoutParams(dp(44), dp(40));
                closeParams.setMarginStart(dp(7));
                header.addView(close, closeParams);
                root.addView(header, new LinearLayout.LayoutParams(-1, dp(44)));

                FrameLayout cameraFrame = new FrameLayout(getContext());
                GradientDrawable cameraBackground = new GradientDrawable();
                cameraBackground.setColor(Color.BLACK);
                cameraBackground.setCornerRadius(dp(16));
                cameraFrame.setBackground(cameraBackground);
                cameraFrame.setClipToOutline(true);
                PreviewView previewView = new PreviewView(getContext());
                previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
                previewView.setScaleType(PreviewView.ScaleType.FILL_CENTER);
                cameraFrame.addView(previewView, new FrameLayout.LayoutParams(-1, -1));
                cameraFrame.addView(new ScanRegionOverlay(getContext()), new FrameLayout.LayoutParams(-1, -1));
                LinearLayout.LayoutParams cameraParams = new LinearLayout.LayoutParams(-1, 0, 1);
                cameraParams.topMargin = dp(2);
                root.addView(cameraFrame, cameraParams);

                // تضع لوحة الكاميرا داخل طبقة تغطي الشاشة وتحجب اللمسات عن التطبيق الخلفي.
                FrameLayout overlay = new FrameLayout(getContext());
                overlay.setBackgroundColor(0x99081222);
                overlay.setClickable(true);
                overlay.setFocusable(true);
                overlay.setOnTouchListener((view, event) -> true);
                FrameLayout.LayoutParams panelParams = new FrameLayout.LayoutParams(
                    (int)(getContext().getResources().getDisplayMetrics().widthPixels * 0.94),
                    (int)(getContext().getResources().getDisplayMetrics().heightPixels * 0.66),
                    Gravity.CENTER
                );
                overlay.addView(root, panelParams);

                dialog = new Dialog(getActivity());
                dialog.setContentView(overlay);
                dialog.setCancelable(true);
                dialog.setCanceledOnTouchOutside(false);
                dialog.setOnDismissListener(d -> stopCamera());
                android.view.Window window = dialog.getWindow();
                if (window != null) {
                    window.setBackgroundDrawableResource(android.R.color.transparent);
                    android.view.WindowManager.LayoutParams windowParams = window.getAttributes();
                    windowParams.width = android.view.WindowManager.LayoutParams.MATCH_PARENT;
                    windowParams.height = android.view.WindowManager.LayoutParams.MATCH_PARENT;
                    windowParams.gravity = Gravity.CENTER;
                    windowParams.dimAmount = 0f;
                    window.setAttributes(windowParams);
                }
                close.setOnClickListener(v -> dialog.dismiss());
                flash.setOnClickListener(v -> {
                    if (camera != null && camera.getCameraInfo().hasFlashUnit()) {
                        boolean enabled = camera.getCameraInfo().getTorchState().getValue() != null
                            && camera.getCameraInfo().getTorchState().getValue() == 1;
                        camera.getCameraControl().enableTorch(!enabled);
                    }
                });
                dialog.show();

                startCamera(previewView);
                JSObject result = new JSObject();
                result.put("opened", true);
                call.resolve(result);
            } catch (Exception e) {
                stopCamera();
                call.reject("تعذر فتح ماسح الباركود.", e);
            }
        });
    }

    private void startCamera(PreviewView previewView) {
        ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(getContext());
        future.addListener(() -> {
            try {
                cameraProvider = future.get();
                Preview.Builder previewBuilder = new Preview.Builder();
                ImageAnalysis.Builder analysisBuilder = new ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST);
                Camera2Interop.Extender<Preview> previewExt = new Camera2Interop.Extender<>(previewBuilder);
                previewExt.setCaptureRequestOption(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                Camera2Interop.Extender<ImageAnalysis> analysisExt = new Camera2Interop.Extender<>(analysisBuilder);
                analysisExt.setCaptureRequestOption(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);

                Preview preview = previewBuilder.build();
                ImageAnalysis analysis = analysisBuilder.build();
                preview.setSurfaceProvider(previewView.getSurfaceProvider());
                analysis.setAnalyzer(analysisExecutor, image -> analyze(image));
                cameraProvider.unbindAll();
                camera = cameraProvider.bindToLifecycle(
                    getActivity(), CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis
                );
                previewView.post(() -> {
                    try {
                        FocusMeteringAction focus = new FocusMeteringAction.Builder(
                            previewView.getMeteringPointFactory().createPoint(previewView.getWidth() / 2f, previewView.getHeight() / 2f)
                        ).setAutoCancelDuration(3, TimeUnit.SECONDS).build();
                        camera.getCameraControl().startFocusAndMetering(focus);
                    } catch (Exception ignored) {}
                });
            } catch (Exception e) {
                JSObject errorData = new JSObject();
                errorData.put("message", "تعذر تشغيل الكاميرا.");
                notifyListeners("scannerError", errorData);
                if (dialog != null) dialog.dismiss();
            }
        }, ContextCompat.getMainExecutor(getContext()));
    }

    private void analyze(ImageProxy proxy) {
        if (scanner == null || scanDelivered) { proxy.close(); return; }
        android.media.Image mediaImage = proxy.getImage();
        if (mediaImage == null) { proxy.close(); return; }
        InputImage image = InputImage.fromMediaImage(mediaImage, proxy.getImageInfo().getRotationDegrees());
        scanner.process(image)
            .addOnSuccessListener(barcodes -> {
                if (scanDelivered) return;
                for (Barcode barcode : barcodes) {
                    String value = barcode.getRawValue();
                    android.graphics.Rect box = barcode.getBoundingBox();
                    if (value == null || box == null) continue;
                    int rotation = proxy.getImageInfo().getRotationDegrees();
                    int width = (rotation == 90 || rotation == 270) ? proxy.getHeight() : proxy.getWidth();
                    int height = (rotation == 90 || rotation == 270) ? proxy.getWidth() : proxy.getHeight();
                    float cx = box.centerX() / (float) width;
                    float cy = box.centerY() / (float) height;
                    // Only accept barcodes whose center falls within the horizontal scan window.
                    if (cx >= 0.10f && cx <= 0.90f && cy >= 0.34f && cy <= 0.66f) {
                        scanDelivered = true;
                        JSObject data = new JSObject();
                        data.put("value", value);
                        getActivity().runOnUiThread(() -> {
                            notifyListeners("barcodeScanned", data);
                            if (dialog != null && dialog.isShowing()) dialog.dismiss();
                        });
                        break;
                    }
                }
            })
            .addOnCompleteListener(task -> proxy.close());
    }

    private void stopCamera() {
        if (cameraProvider != null) {
            try { cameraProvider.unbindAll(); } catch (Exception ignored) {}
            cameraProvider = null;
        }
        camera = null;
        if (analysisExecutor != null) {
            analysisExecutor.shutdown();
            analysisExecutor = null;
        }
        if (scanner != null) {
            try { scanner.close(); } catch (Exception ignored) {}
            scanner = null;
        }
    }

    private TextView scannerIconButton(String glyph, String description) {
        TextView button = new TextView(getContext());
        button.setText(glyph);
        button.setTextColor(Color.WHITE);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, glyph.equals("×") ? 30 : 22);
        button.setTypeface(android.graphics.Typeface.DEFAULT, android.graphics.Typeface.BOLD);
        button.setGravity(Gravity.CENTER);
        button.setContentDescription(description);
        GradientDrawable background = new GradientDrawable();
        background.setColor(0xFF26364F);
        background.setCornerRadius(dp(12));
        button.setBackground(background);
        button.setClickable(true);
        button.setFocusable(true);
        button.setSoundEffectsEnabled(false);
        return button;
    }

    private int dp(float value) {
        return (int)(value * getContext().getResources().getDisplayMetrics().density + 0.5f);
    }

    @Override
    protected void handleOnDestroy() {
        if (dialog != null && dialog.isShowing()) dialog.dismiss();
        stopCamera();
        super.handleOnDestroy();
    }

    private static class ScanRegionOverlay extends View {
        private final Paint shade = new Paint(3);
        private final Paint border = new Paint(3);
        ScanRegionOverlay(android.content.Context context) {
            super(context);
            shade.setColor(0x99000000);
            border.setColor(0xFF35D39A);
            border.setStyle(Paint.Style.STROKE);
            border.setStrokeWidth(5f * getResources().getDisplayMetrics().density);
        }
        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float left = getWidth() * 0.10f, right = getWidth() * 0.90f;
            float top = getHeight() * 0.36f, bottom = getHeight() * 0.64f;
            canvas.drawRect(0, 0, getWidth(), top, shade);
            canvas.drawRect(0, bottom, getWidth(), getHeight(), shade);
            canvas.drawRect(0, top, left, bottom, shade);
            canvas.drawRect(right, top, getWidth(), bottom, shade);
            canvas.drawRoundRect(new RectF(left, top, right, bottom), 12f, 12f, border);
        }
    }
}
