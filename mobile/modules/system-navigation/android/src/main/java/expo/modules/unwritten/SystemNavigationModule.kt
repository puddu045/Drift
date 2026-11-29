package expo.modules.unwritten

import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SystemNavigationModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("UnwrittenSystemNavigation")
    Function("bottomButtonInset") {
      val view = appContext.currentActivity?.window?.decorView
      val insets = view?.let { ViewCompat.getRootWindowInsets(it) }
      if (view == null || insets == null) return@Function null
      val navigation = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
      val tappable = insets.getInsets(WindowInsetsCompat.Type.tappableElement()).bottom
      minOf(navigation, tappable) / view.resources.displayMetrics.density
    }
  }
}
