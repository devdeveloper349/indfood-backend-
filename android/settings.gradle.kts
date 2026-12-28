pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

// One Gradle project, 4 separate applications + 1 shared core module.
// Structure mirrors ApnaMilk (ai-dairy-manager/android): separate app
// modules with their own applicationId, sharing only the core library.
rootProject.name = "INDfoodNative"
include(":core")
include(":app-customer")
include(":app-restaurant")
include(":app-rider")
include(":app-admin")
