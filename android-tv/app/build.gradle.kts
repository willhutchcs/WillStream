plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.willstream.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.willstream.tv"
        minSdk = 24
        targetSdk = 35
        versionCode = 32
        versionName = "1.5.9"
        buildConfigField("String", "UPDATE_REPOSITORY_OWNER", "\"willhutchcs\"")
        buildConfigField("String", "UPDATE_REPOSITORY_NAME", "\"WillStream\"")
    }

    val debugKeystorePath = System.getenv("WILLSTREAM_DEBUG_KEYSTORE_FILE")
    if (!debugKeystorePath.isNullOrBlank()) {
        signingConfigs.getByName("debug").apply {
            storeFile = file(debugKeystorePath)
            storePassword = System.getenv("WILLSTREAM_DEBUG_KEYSTORE_STORE_PASSWORD") ?: "android"
            keyAlias = System.getenv("WILLSTREAM_DEBUG_KEY_ALIAS") ?: "androiddebugkey"
            keyPassword = System.getenv("WILLSTREAM_DEBUG_KEY_PASSWORD") ?: "android"
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("debug")
            isMinifyEnabled = true
            isShrinkResources = true
            buildConfigField("String", "UPDATE_ASSET_NAME", "\"WillStream-TV.apk\"")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            applicationIdSuffix = ".debug"
            buildConfigField("String", "UPDATE_ASSET_NAME", "\"WillStream-TV-debug.apk\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
    }
}

dependencies {
    implementation("io.coil-kt:coil:2.7.0")
    implementation("io.coil-kt:coil-svg:2.7.0")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("androidx.cardview:cardview:1.0.0")
    implementation("androidx.constraintlayout:constraintlayout:2.2.0")

    // Native hardware-accelerated HLS/DASH playback
    val media3Version = "1.5.1"
    implementation("androidx.media3:media3-exoplayer:$media3Version")
    implementation("androidx.media3:media3-exoplayer-hls:$media3Version")
    implementation("androidx.media3:media3-exoplayer-dash:$media3Version")
    implementation("androidx.media3:media3-ui:$media3Version")
    implementation("androidx.media3:media3-datasource-okhttp:$media3Version")

    // Lightweight HTTP client for Scoreboards, Stream Probing & Optional Home Server
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("com.squareup.okhttp3:okhttp-dnsoverhttps:4.12.0")
    implementation("androidx.webkit:webkit:1.12.1")

    // On-device Willblock AI commercial detection
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.23.0")
}
