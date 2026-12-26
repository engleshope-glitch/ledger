import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/*
 * 가계부 카드알림 수집기 (초경량).
 *   - 기존 가계부 Android 앱(com.ledgermanager.ledger)과 다른 applicationId 라서 공존 설치된다.
 *   - WebView·웹 에셋·폰트·위젯·Compose·WorkManager·coroutines 를 모두 뺀다.
 *     Android 프레임워크(NotificationListenerService·JobScheduler·HttpURLConnection)만 쓴다.
 *   - 릴리스 서명 정보가 있으면 서명하고, 없으면 서명 없는 릴리스 APK(app-release-unsigned.apk)를 만든다.
 *     (디버그 APK 는 AGP 가 만드는 디버그 키로 서명되어 곧바로 설치할 수 있다.)
 */
val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties().apply {
    if (keystorePropertiesFile.exists()) {
        FileInputStream(keystorePropertiesFile).use { load(it) }
    }
}
fun signingValue(property: String, env: String): String? =
    System.getenv(env)?.takeIf { it.isNotBlank() } ?: keystoreProperties.getProperty(property)?.takeIf { it.isNotBlank() }

val storeFilePath = signingValue("storeFile", "LEDGER_COLLECTOR_KEYSTORE_FILE")
val storePasswordValue = signingValue("storePassword", "LEDGER_COLLECTOR_KEYSTORE_PASSWORD")
val keyAliasValue = signingValue("keyAlias", "LEDGER_COLLECTOR_KEY_ALIAS")
val keyPasswordValue = signingValue("keyPassword", "LEDGER_COLLECTOR_KEYSTORE_PASSWORD")
val hasReleaseSigning = !storeFilePath.isNullOrBlank() && !storePasswordValue.isNullOrBlank()

android {
    // 코드·리소스는 기존 가계부 앱과 같은 패키지(com.ledgermanager.ledger)를 그대로 써서
    // 재사용 모듈을 한 줄도 고치지 않는다. 설치 ID(applicationId)만 달라 공존 설치된다.
    namespace = "com.ledgermanager.ledger"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.ledgermanager.ledger.collector"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        vectorDrawables { useSupportLibrary = true }
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = rootProject.file(storeFilePath!!)
                storePassword = storePasswordValue
                keyAlias = keyAliasValue ?: "ledgermanager"
                keyPassword = keyPasswordValue ?: storePasswordValue
            }
        }
    }

    buildTypes {
        debug {
            versionNameSuffix = "-debug"
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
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
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
        unitTests.all {
            it.jvmArgs("-Xmx512m", "-Xss512k", "-XX:ActiveProcessorCount=1", "-XX:+UseSerialGC")
            it.testLogging {
                events("passed", "skipped", "failed")
            }
        }
    }

    lint {
        abortOnError = true
        checkReleaseBuilds = true
        warningsAsErrors = false
    }
}

dependencies {
    // 카드 알림 수집은 Android 프레임워크 API 와 HttpURLConnection 만 씁니다.
    // 외부 라이브러리를 넣지 않아 APK 가 아주 작습니다.
    testImplementation("junit:junit:4.13.2")
}
