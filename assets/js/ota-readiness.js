import { Capacitor } from "@capacitor/core";
import { LiveUpdate } from "@capawesome/capacitor-live-update";

const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

// Confirm the bundle selected by the previous launch before the app starts login.
export const otaReady = isNativeAndroid
  ? LiveUpdate.ready().then(result => {
      if (result?.rollback) console.warn("Stock OTA bundle rolled back to the built-in version.");
      return result;
    }).catch(error => {
      console.warn("Stock OTA readiness confirmation failed:", error);
      return null;
    })
  : Promise.resolve(null);

export async function getActiveOtaInfo() {
  if (!isNativeAndroid) return null;
  await otaReady;
  const bundle = await LiveUpdate.getCurrentBundle();
  const bundleId = bundle?.bundleId || "";
  const match = bundleId.match(/^stock-web-(\\d+\\.\\d+\\.\\d+\\.\\d+)-/);
  return { bundleId, version: match?.[1] || null };
}
