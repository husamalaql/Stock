import { Capacitor } from "@capacitor/core";
import { LiveUpdate } from "@capawesome/capacitor-live-update";

const MANIFEST_URL = "https://raw.githubusercontent.com/husamalaql/Stock/main/live-update-manifest.json";
const RELEASE_PREFIX = "https://github.com/husamalaql/Stock/releases/download/ota-latest/";
const button = document.getElementById("stock-update-button");
const status = document.getElementById("stock-update-status");
const versionLabel = document.getElementById("stock-app-version");
const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

function currentWebVersion() {
  return document.querySelector('meta[name="app-version"]')?.content || "1.0.0";
}

function compareVersions(left, right) {
  const a = String(left).split(".").map(Number);
  const b = String(right).split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference) return difference > 0 ? 1 : -1;
  }
  return 0;
}

function setStatus(message, state = "") {
  if (!status) return;
  status.textContent = message;
  status.dataset.state = state;
}

async function fetchManifest() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(MANIFEST_URL + "?t=" + Date.now(), {
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) throw new Error("تعذر الوصول إلى خادم التحديثات.");
    const manifest = await response.json();
    if (
      !manifest.version ||
      !manifest.bundleId ||
      !manifest.url ||
      !manifest.checksum ||
      !/^[a-f0-9]{64}$/i.test(manifest.checksum) ||
      !manifest.url.startsWith(RELEASE_PREFIX)
    ) {
      throw new Error("بيانات التحديث غير صالحة.");
    }
    return manifest;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("انتهت مهلة الاتصال بخادم التحديثات.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

// This only confirms that the already-loaded bundle works; it does not contact the update server.
const readyPromise = isNativeAndroid
  ? LiveUpdate.ready().then(result => {
      if (result.rollback) {
        console.warn("Stock OTA bundle rolled back to the built-in version.");
      }
      return result;
    }).catch(error => {
      console.warn("Stock OTA readiness confirmation failed:", error);
      throw error;
    })
  : Promise.resolve(null);

if (versionLabel) versionLabel.textContent = "الإصدار الحالي: " + currentWebVersion();

button?.addEventListener("click", async () => {
  if (button.disabled) return;
  button.disabled = true;
  button.textContent = "جارٍ التحقق...";
  setStatus("جارٍ الاتصال بخادم التحديثات...");
  try {
    if (!isNativeAndroid) {
      setStatus("فحص التحديثات متاح داخل تطبيق Android فقط.", "error");
      return;
    }

    await readyPromise;
    const [manifest, currentBundle, nextBundle, nativeVersion] = await Promise.all([
      fetchManifest(),
      LiveUpdate.getCurrentBundle(),
      LiveUpdate.getNextBundle(),
      LiveUpdate.getVersionName()
    ]);

    if (manifest.minAppVersion && compareVersions(nativeVersion.versionName, manifest.minAppVersion) < 0) {
      setStatus(
        "يتطلب هذا التحديث تثبيت APK أحدث. إصدار التطبيق المطلوب: " + manifest.minAppVersion,
        "error"
      );
      return;
    }

    if (currentBundle.bundleId === manifest.bundleId) {
      if (versionLabel) versionLabel.textContent = "الإصدار الحالي: " + manifest.version;
      setStatus("لا يوجد تحديث جديد. أنت تستخدم الإصدار " + manifest.version, "success");
      return;
    }

    if (nextBundle.bundleId !== manifest.bundleId) {
      setStatus("يتوفر الإصدار " + manifest.version + " — جارٍ تنزيل التحديث والتحقق من سلامته...");
      await LiveUpdate.downloadBundle({
        url: manifest.url,
        bundleId: manifest.bundleId,
        checksum: manifest.checksum,
        artifactType: "zip"
      });
      await LiveUpdate.setNextBundle({ bundleId: manifest.bundleId });
    }

    setStatus("تم تنزيل الإصدار " + manifest.version + " والتحقق منه. جارٍ تطبيق التحديث...", "success");
    button.textContent = "جارٍ تطبيق التحديث...";
    await LiveUpdate.reload();
  } catch (error) {
    console.error("Stock manual update failed:", error);
    setStatus(error?.message || "تعذر التحقق من التحديث. حاول مرة أخرى عند توفر الإنترنت.", "error");
  } finally {
    button.disabled = false;
    button.textContent = "التحقق من وجود تحديث";
  }
});
