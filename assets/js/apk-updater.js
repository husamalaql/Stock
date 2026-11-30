import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { FileTransfer } from "@capacitor/file-transfer";
import { Filesystem, Directory } from "@capacitor/filesystem";

const ApkInstaller = registerPlugin("ApkInstaller");
const MANIFEST_URL = "https://raw.githubusercontent.com/husamalaql/Stock/main/apk-update-manifest.json";
let activeManifest = null;
let downloadInProgress = false;

const isAndroidApp = () =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

function compareVersions(left, right) {
  const a = String(left).split(".").map(Number);
  const b = String(right).split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] || 0) - (b[i] || 0);
    if (difference) return difference > 0 ? 1 : -1;
  }
  return 0;
}

async function fetchManifest() {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(MANIFEST_URL + "?t=" + Date.now(), {
      cache: "no-store",
      signal: controller.signal
    });
    if (!response.ok) throw new Error("تعذر الاتصال بخادم تحديثات التطبيق.");
    const manifest = await response.json();
    if (
      !manifest.version ||
      typeof manifest.apk !== "string" ||
      !manifest.apk.startsWith("https://github.com/husamalaql/Stock/releases/download/apk-latest/")
    ) {
      throw new Error("بيانات تحديث APK غير صالحة.");
    }
    return manifest;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("انتهت مهلة الاتصال بخادم التحديثات.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function checkApkUpdate() {
  if (!isAndroidApp()) return { status: "unsupported" };
  const [manifest, appInfo] = await Promise.all([fetchManifest(), App.getInfo()]);
  activeManifest = manifest;
  if (compareVersions(manifest.version, appInfo.version) <= 0) {
    return { status: "current", version: appInfo.version };
  }
  return {
    status: "available",
    version: manifest.version,
    currentVersion: appInfo.version,
    notes: manifest.notes || "",
    required: Boolean(manifest.required)
  };
}

export async function downloadAndInstallApkUpdate(onProgress = () => {}) {
  if (downloadInProgress) throw new Error("يوجد تنزيل تحديث جارٍ بالفعل.");
  if (!isAndroidApp()) throw new Error("تحديث APK متاح داخل تطبيق Android فقط.");
  downloadInProgress = true;

  let progressListener;
  const filePath = "updates/stock-" + (activeManifest?.version || "latest") + ".apk";
  try {
    const manifest = activeManifest || await fetchManifest();
    const permission = await ApkInstaller.canInstallUnknownApps();
    if (!permission.granted) {
      await ApkInstaller.openInstallUnknownAppsSettings();
      return { status: "permission-required" };
    }

    await Filesystem.mkdir({
      directory: Directory.Data,
      path: "updates",
      recursive: true
    }).catch(() => {});

    const fileInfo = await Filesystem.getUri({
      directory: Directory.Data,
      path: filePath
    });

    await Filesystem.deleteFile({
      directory: Directory.Data,
      path: filePath
    }).catch(() => {});

    progressListener = await FileTransfer.addListener("progress", event => {
      const total = Number(event.contentLength || event.total || 0);
      const received = Number(event.bytes || event.loaded || 0);
      const percent = total > 0 ? Math.max(0, Math.min(99, received / total * 100)) : 0;
      onProgress(percent);
    });

    try {
      await FileTransfer.downloadFile({
        url: manifest.apk,
        path: fileInfo.uri,
        progress: true
      });
    } catch (error) {
      await Filesystem.deleteFile({ directory: Directory.Data, path: filePath }).catch(() => {});
      throw error;
    }

    const downloaded = await Filesystem.stat({
      directory: Directory.Data,
      path: filePath
    });
    if (!downloaded.size || downloaded.size < 500000) {
      await Filesystem.deleteFile({ directory: Directory.Data, path: filePath }).catch(() => {});
      throw new Error("لم يكتمل تنزيل ملف التحديث.");
    }

    onProgress(100);
    await ApkInstaller.installApk({ filePath: fileInfo.uri });
    return { status: "installer-opened", version: manifest.version };
  } finally {
    if (progressListener) await progressListener.remove();
    downloadInProgress = false;
  }
}

export function initializeApkUpdates() {
  if (!isAndroidApp()) return;
  window.checkStockApkUpdate = checkApkUpdate;
  window.installStockApkUpdate = downloadAndInstallApkUpdate;
}
