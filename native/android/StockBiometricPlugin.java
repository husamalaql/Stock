package com.husam.stock;

import android.app.Activity;

import androidx.annotation.NonNull;
import androidx.fragment.app.FragmentActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executor;

@CapacitorPlugin(name = "StockBiometric")
public class StockBiometricPlugin extends Plugin {

    private static final int AUTHENTICATORS = BiometricManager.Authenticators.BIOMETRIC_STRONG;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        int result = BiometricManager.from(getContext()).canAuthenticate(AUTHENTICATORS);
        JSObject response = new JSObject();
        response.put("available", result == BiometricManager.BIOMETRIC_SUCCESS);
        response.put("status", result);
        call.resolve(response);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed() || !(activity instanceof FragmentActivity)) {
            call.reject("تعذر فتح نافذة التحقق بالبصمة.");
            return;
        }

        int availability = BiometricManager.from(getContext()).canAuthenticate(AUTHENTICATORS);
        if (availability != BiometricManager.BIOMETRIC_SUCCESS) {
            call.reject("بصمة الهاتف غير متاحة أو لم يتم إعداد بصمة في إعدادات الجهاز.");
            return;
        }

        // BiometricPrompt must be created and started on the FragmentActivity main thread.
        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed() || !(activity instanceof FragmentActivity)) {
                call.reject("تعذر فتح نافذة البصمة لأن شاشة التطبيق لم تعد نشطة.");
                return;
            }

            try {
                Executor executor = ContextCompat.getMainExecutor(activity);
                BiometricPrompt prompt = new BiometricPrompt((FragmentActivity) activity, executor,
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            JSObject response = new JSObject();
                            response.put("authenticated", true);
                            call.resolve(response);
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                            call.reject(errString.toString());
                        }

                        @Override
                        public void onAuthenticationFailed() {
                            // Keep the system prompt open so another fingerprint can be tried.
                        }
                    });

                BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("تسجيل الدخول إلى Stock")
                    .setSubtitle("استخدم بصمة الهاتف للمتابعة")
                    .setNegativeButtonText("استخدام الرقم السري")
                    .setAllowedAuthenticators(AUTHENTICATORS)
                    .setConfirmationRequired(false)
                    .build();

                prompt.authenticate(promptInfo);
            } catch (Exception error) {
                String message = error.getMessage();
                call.reject("تعذر تشغيل التحقق بالبصمة" + (message == null ? "." : ": " + message), error);
            }
        });
    }
}
