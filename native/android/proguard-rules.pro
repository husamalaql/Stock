# Preserve Capacitor plugin entry points, which are discovered and invoked through annotations/reflection.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}

# Keep Stock's native Capacitor plugins and their callback methods intact.
-keep class com.husam.stock.** { *; }
