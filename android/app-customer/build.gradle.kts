plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "com.indfooddev.customer"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.indfooddev.customer"
        minSdk = 26
        targetSdk = 35
        // Native rewrite: upgrades directly over the old WebView app (1.7.1 / code 24).
        versionCode = 25
        versionName = "2.0.0"

        // Same deployed INDFood backend as the old app (public HTTPS URL, not a secret).
        buildConfigField("String", "API_BASE_URL", "\"https://indfood-backend-la4k.onrender.com/api/\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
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
        compose = true
        buildConfig = true
    }
    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    implementation(project(":core"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.animation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)
    implementation(libs.kotlinx.coroutines.android)

    // Razorpay native checkout (same backend verify flow as the old web app)
    implementation("com.razorpay:checkout:1.6.34")
    // Dish / restaurant photos
    implementation("io.coil-kt:coil-compose:2.7.0")
    // OpenStreetMap (purane Leaflet map jaisa asal map)
    implementation("org.osmdroid:osmdroid-android:6.1.20")

    debugImplementation(libs.androidx.compose.ui.tooling)
}
