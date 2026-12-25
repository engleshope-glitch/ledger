#!/bin/sh
# 작은 빌드 환경용: JDK 17 · Android SDK 35, 데몬 없이 한 번에 하나씩.
#   ./build.sh :app:testDebugUnitTest :app:lintRelease :app:assembleDebug
# 환경변수 JAVA_HOME / ANDROID_HOME / GRADLE_USER_HOME 이 이미 있으면 그것을 그대로 씁니다.
set -e
for j in /workspace/.toolchain/jdk-17.0.21.1+2 /workspace/.toolchain/jdk; do
  if [ -d "$j" ]; then
    export JAVA_HOME="$j"
    export PATH="$JAVA_HOME/bin:$PATH"
    break
  fi
done
if [ -d /workspace/.toolchain/sdk ]; then
  export ANDROID_HOME=/workspace/.toolchain/sdk
  export ANDROID_SDK_ROOT=/workspace/.toolchain/sdk
fi
[ -n "$GRADLE_USER_HOME" ] || export GRADLE_USER_HOME=/workspace/tmp/gradle-home
export GRADLE_OPTS="-Dorg.gradle.jvmargs=-Xmx1536m -XX:MaxMetaspaceSize=512m -Xss1m -XX:ActiveProcessorCount=2 -Dorg.gradle.vfs.watch=false"
exec ./gradlew --no-daemon --no-watch-fs --max-workers=2 "$@"
