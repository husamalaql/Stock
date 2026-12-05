import { Capacitor } from "@capacitor/core";
import { otaReady, getActiveOtaInfo } from "./ota-readiness.js";
import { LiveUpdate } from "@capawesome/capacitor-live-update";
import { initializeApkUpdates, checkApkUpdate, downloadAndInstallApkUpdate } from "./apk-updater.js";

const MANIFEST_URL = "https://raw.githubusercontent.com/husamalaql/Stock/main/live-update-manifest.json";
const RELEASE_PREFIX = "https://github.com/husamalaql/Stock/releases/download/ota-latest/";
const button = document.getElementById("stock-update-button");
const status = document.getElementById("stock-update-status");
const versionLabel = document.getElementById("stock-app-version");
const downloadProgress = document.getElementById("stock-download-progress");
const downloadProgressFill = document.getElementById("stock-download-progress-fill");
const downloadProgressText = document.getElementById("stock-download-progress-text");

function showDownloadProgress(percent) {
  if (!downloadProgress || !downloadProgressFill || !downloadProgressText) return;
  const numericPercent = Number(percent);
  const value = Number.isFinite(numericPercent) ? Math.max(0, Math.min(100, Math.round(numericPercent))) : 0;
  downloadProgress.hidden = false;
  downloadProgressFill.style.width = value + "%";
  downloadProgress.setAttribute("aria-valuenow", String(value));
  downloadProgressText.textContent = value + "%";
}
const isNativeAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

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

function setUpdateButton(message, state = "idle") {
  if (!button) return;
  button.textContent = message;
  button.dataset.state = state;
}

async function fetchManifest() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(MANIFEST_URL + "?t=" + Date.now(), {
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) throw new Error("تعذر الوصول إلى خادم تحديث الواجهة.");
    const manifest = await response.json();
    if (
      !manifest.version ||
      !manifest.bundleId ||
      !manifest.url ||
      !manifest.checksum ||
      !/^[a-f0-9]{64}$/i.test(manifest.checksum) ||
      !manifest.url.startsWith(RELEASE_PREFIX)
    ) {
      throw new Error("بيانات تحديث الواجهة غير صالحة.");
    }
    return manifest;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("انتهت مهلة الاتصال بخادم التحديثات.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function refreshCurrentVersion() {
  if (!versionLabel) return;
  versionLabel.textContent = "الإصدار الحالي: جارٍ التحقق...";
  try {
    const active = await getActiveOtaInfo();
    versionLabel.textContent = active?.version
      ? "الإصدار الحالي: " + active.version
      : "الإصدار الحالي: النسخة المضمّنة";
  } catch (error) {
    console.warn("Could not read active Stock OTA version:", error);
    versionLabel.textContent = "الإصدار الحالي: غير متاح";
  }
}
refreshCurrentVersion();

initializeApkUpdates();

button?.addEventListener("click", async () => {
  if (button.disabled) return;
  button.disabled = true;
  setUpdateButton("جارٍ التحقق من التحديث...", "checking");
  setStatus("جارٍ التحقق من تحديث التطبيق والواجهة...");

  try {
    if (!isNativeAndroid) {
      setUpdateButton("إعادة التحقق من التحديث", "error");
      setStatus("فحص التحديثات متاح داخل تطبيق Android فقط.", "error");
      return;
    }

    // Native APK updates take priority over web-only OTA updates.
    const apkUpdate = await checkApkUpdate();
    if (apkUpdate.status === "available") {
      setUpdateButton("هناك تحديث جديد", "available");
      const details = [
        "يتوفر إصدار جديد من تطبيق Stock.",
        "الإصدار الحالي: " + apkUpdate.currentVersion,
        "الإصدار الجديد: " + apkUpdate.version,
        apkUpdate.notes ? "التغييرات: " + apkUpdate.notes : "",
        "",
        "سيتم تنزيل APK وفتح شاشة تثبيته فوق النسخة الحالية. لن يتم حذف بيانات SQLite."
      ].filter(Boolean).join("\n");

      if (!window.confirm(details)) {
        setUpdateButton("هناك تحديث جديد", "available");
        setStatus("تم إلغاء تثبيت التحديث. لم يتم تغيير التطبيق.");
        return;
      }

      setUpdateButton("جارٍ تنزيل التحديث...", "checking");
      setStatus("جارٍ تنزيل ملف التثبيت...");
      showDownloadProgress(0);
      const result = await downloadAndInstallApkUpdate(percent => {
        showDownloadProgress(percent);
        setStatus("جارٍ تنزيل ملف APK: " + Math.round(percent) + "%");
      });

      if (result.status === "permission-required") {
        setUpdateButton("هناك تحديث جديد", "available");
        setStatus("اكتمل تنزيل الملف. اسمح الآن بتثبيت التطبيقات من هذا المصدر، ثم ارجع واضغط التحقق مرة أخرى؛ لن يعاد تنزيل الملف.", "error");
        return;
      }
      if (result.status === "installer-opened") {
        showDownloadProgress(100);
        setUpdateButton("هناك تحديث جديد", "available");
        setStatus("اكتمل التنزيل. أكمل التثبيت من شاشة Android التي ظهرت.", "success");
        return;
      }
      return;
    }

    await otaReady;
    const [manifest, currentBundle, nextBundle, nativeVersion] = await Promise.all([
      fetchManifest(),
      LiveUpdate.getCurrentBundle(),
      LiveUpdate.getNextBundle(),
      LiveUpdate.getVersionName()
    ]);

    if (manifest.minAppVersion && compareVersions(nativeVersion.versionName, manifest.minAppVersion) < 0) {
      setStatus("تحديث الواجهة يتطلب تثبيت APK أحدث أولاً: " + manifest.minAppVersion, "error");
      return;
    }

    if (currentBundle.bundleId === manifest.bundleId) {
      if (versionLabel) versionLabel.textContent = "الإصدار الحالي: " + manifest.version;
      setUpdateButton("تم التحديث إلى آخر إصدار", "current");
      setStatus("لا يوجد تحديث جديد. التطبيق والواجهة محدثان.", "success");
      return;
    }

    setUpdateButton("هناك تحديث جديد", "available");
    if (nextBundle.bundleId !== manifest.bundleId) {
      setUpdateButton("جارٍ تنزيل تحديث الواجهة...", "checking");
      setStatus("يتوفر تحديث للواجهة — جارٍ تنزيله والتحقق من سلامته...");

      // A previous interrupted download can leave the bundle ID registered.
      // Remove only this failed/pending target so a fresh attempt is possible.
      const knownBundles = await LiveUpdate.getBundles();
      if ((knownBundles.bundleIds || []).includes(manifest.bundleId)) {
        await LiveUpdate.deleteBundle({ bundleId: manifest.bundleId });
      }

      const downloadOptions = {
        url: manifest.url,
        bundleId: manifest.bundleId,
        checksum: manifest.checksum,
        artifactType: "zip"
      };

      try {
        await LiveUpdate.downloadBundle(downloadOptions);
      } catch (firstError) {
        console.warn("First OTA download attempt failed; cleaning and retrying:", firstError);
        await LiveUpdate.deleteBundle({ bundleId: manifest.bundleId }).catch(() => {});
        const separator = manifest.url.includes("?") ? "&" : "?";
        await LiveUpdate.downloadBundle({
          ...downloadOptions,
          url: manifest.url + separator + "retry=" + Date.now()
        });
      }

      await LiveUpdate.setNextBundle({ bundleId: manifest.bundleId });
    }

    setUpdateButton("جارٍ تطبيق التحديث...", "checking");
    setStatus("تم تنزيل تحديث الواجهة. جارٍ تطبيقه...", "success");
    await LiveUpdate.reload();
  } catch (error) {
    console.error("Stock update check failed:", error);
    setUpdateButton("إعادة التحقق من التحديث", "error");
    setStatus(error?.message || "تعذر التحقق من التحديث. حاول مرة أخرى عند توفر الإنترنت.", "error");
  } finally {
    button.disabled = false;
  }
});
