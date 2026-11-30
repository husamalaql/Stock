import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.husam.stock",
  appName: "Stock",
  webDir: "dist",
  server: {
    androidScheme: "https"
  },
  plugins: {
    CapacitorSQLite: {
      androidIsEncryption: false
    }
  }
};

export default config;
