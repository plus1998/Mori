import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

// Environment values take precedence over the gitignored android/key.properties.
// Locally, the keystore and alias default to ~/.eco/signing/mori-release.jks
// and mori-release. CI must set MORI_ANDROID_KEYSTORE_PATH for its runner.
val signingProperties = Properties().apply {
    val propertiesFile = rootProject.file("key.properties")
    if (propertiesFile.isFile) propertiesFile.inputStream().use { load(it) }
}
fun signingValue(environment: String, property: String): String? =
    System.getenv(environment)?.takeIf { it.isNotBlank() }
        ?: signingProperties.getProperty(property)?.takeIf { it.isNotBlank() }

val releaseStorePath = signingValue("MORI_ANDROID_KEYSTORE_PATH", "storeFile")
    ?: "${System.getProperty("user.home")}/.eco/signing/mori-release.jks"
val releaseStorePassword = signingValue("MORI_ANDROID_KEYSTORE_PASSWORD", "storePassword")
val releaseKeyAlias = signingValue("MORI_ANDROID_KEY_ALIAS", "keyAlias") ?: "mori-release"
val releaseKeyPassword = signingValue("MORI_ANDROID_KEY_PASSWORD", "keyPassword")
val requireReleaseSigning = System.getenv("MORI_ANDROID_REQUIRE_RELEASE_SIGNING")?.equals("true", ignoreCase = true) == true ||
    System.getenv("CI")?.let { it.isNotBlank() && !it.equals("false", ignoreCase = true) } == true
val hasReleaseSigning = releaseStorePassword != null && releaseKeyPassword != null
val hasPartialReleaseSigning = (releaseStorePassword == null) != (releaseKeyPassword == null)

// Validate only when a release task is actually requested; IDE sync and debug
// builds do not require release credentials. Never print credential values.
gradle.taskGraph.whenReady {
    if (allTasks.any { it.project == project && it.name.contains("Release", ignoreCase = true) }) {
        if (hasPartialReleaseSigning || (requireReleaseSigning && !hasReleaseSigning)) {
            throw GradleException("Release signing requires MORI_ANDROID_KEYSTORE_PASSWORD and MORI_ANDROID_KEY_PASSWORD (or storePassword and keyPassword in android/key.properties). Set MORI_ANDROID_KEYSTORE_PATH and MORI_ANDROID_KEY_ALIAS as needed.")
        }
        if (!hasReleaseSigning) {
            logger.warn("Release signing is not configured; using the local debug key. Set MORI_ANDROID_REQUIRE_RELEASE_SIGNING=true to forbid this fallback.")
        }
    }
}

android {
    namespace = "com.eco.eco_mobile"
    compileSdk = maxOf(flutter.compileSdkVersion, 36)
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    defaultConfig {
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    flavorDimensions += "environment"
    productFlavors {
        create("prod") {
            dimension = "environment"
            applicationId = "com.eco.eco_mobile"
            resValue("string", "app_name", "Mori")
        }
        create("dev") {
            dimension = "environment"
            applicationId = "com.eco.eco_mobile.dev"
            resValue("string", "app_name", "Mori Dev")
        }
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("moriRelease") {
                storeFile = rootProject.file(releaseStorePath)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.getByName(if (hasReleaseSigning) "moriRelease" else "debug")
        }
    }
}

flutter {
    source = "../.."
}

dependencies {
    implementation("androidx.core:core:1.17.0")
    implementation("org.apache.commons:commons-compress:1.27.1")
    testImplementation("junit:junit:4.13.2")
    // Flutter's integration_test requests runner 1.2+ in the app variant;
    // align debug runtime and AndroidTest so the current runner is selected.
    debugImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
}
