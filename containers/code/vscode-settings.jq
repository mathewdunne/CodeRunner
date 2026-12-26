# Merges CodeRunner's editor defaults into a VS Code settings file. Run by
# init-frc-setup for the machine settings ($mode "defaults") and for an existing
# project .vscode/settings.json ($mode "project").

def oldJdtVmargs:
  type == "string" and (contains("-Xmx8G") or contains("-Xmx2G"));
if $mode == "project" then
  if (."java.jdt.ls.vmargs" | oldJdtVmargs) then
    ."java.jdt.ls.vmargs" = $jdtVmargs
  else
    .
  end
else
  if (."java.jdt.ls.vmargs" == null or (."java.jdt.ls.vmargs" | oldJdtVmargs)) then
    ."java.jdt.ls.vmargs" = $jdtVmargs
  else
    .
  end
end
# Images before WPILib 2027 wrote these exact JDK 17/21 values. Those JDKs are
# gone, so drop our old values; anything a student changed is left alone.
| if ."java.jdt.ls.java.home" == "/usr/lib/jvm/jdk-21"
  then del(."java.jdt.ls.java.home")
  else .
  end
| if ."java.import.gradle.java.home" == "/usr/lib/jvm/jdk-17"
  then del(."java.import.gradle.java.home")
  else .
  end
| if ."java.configuration.runtimes" == [
      { "name": "JavaSE-17", "path": "/usr/lib/jvm/jdk-17", "default": true },
      { "name": "JavaSE-21", "path": "/usr/lib/jvm/jdk-21" }
    ]
  then del(."java.configuration.runtimes")
  else .
  end
| ."java.import.gradle.java.home" //= $javaHome
| ."java.configuration.runtimes" //= [
    { "name": "JavaSE-25", "path": $javaHome, "default": true }
  ]
| ."java.gradle.buildServer.enabled" //= "off"
| ."gradle.autoDetect" //= "off"
# vscode-gradle passes this setting to Tooling API
# BuildLauncher.setJvmArguments(), which Gradle 8.11 rejects as build
# arguments. gradle.properties already applies the same daemon limits.
| if $mode != "project" or
    ."java.import.gradle.jvmArguments" == $gradleJvmargs or
    ."java.import.gradle.jvmArguments" == $defaultGradleJvmargs
  then del(."java.import.gradle.jvmArguments")
  else .
  end
# These build arguments are also redundant with gradle.properties, and
# --no-daemon is not supported by Tooling API BuildLauncher arguments.
| if $mode != "project" or
    ."java.import.gradle.arguments" == $legacyGradleArgs
  then del(."java.import.gradle.arguments")
  else .
  end
| (if $mode == "project" then . else
    ."workbench.colorTheme" //= "Default Dark Modern"
  end)
