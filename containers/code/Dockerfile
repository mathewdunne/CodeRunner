ARG SPOTLESS_GRADLE_VERSION=1.2.1
ARG SPOTLESS_GRADLE_COMMIT=c11a273a11454bfc06fc9cbb19290d5c330e884c

# The publisher does not attach VSIX files to GitHub releases and the extension
# is absent from Open VSX. Build the pinned MIT-licensed source instead of
# downloading the Marketplace artifact (which is not licensed for VSCodium).
FROM node:24-slim AS spotless-builder

ARG SPOTLESS_GRADLE_VERSION
ARG SPOTLESS_GRADLE_COMMIT

RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends ca-certificates wget \
    && rm -rf /var/lib/apt/lists/* \
    && wget -q "https://github.com/badsyntax/vscode-spotless-gradle/archive/${SPOTLESS_GRADLE_COMMIT}.tar.gz" \
       -O /tmp/vscode-spotless-gradle.tar.gz \
    && mkdir -p /src \
    && tar xzf /tmp/vscode-spotless-gradle.tar.gz --strip-components=1 -C /src \
    && cd /src \
    && npm ci --ignore-scripts \
    && npm version "${SPOTLESS_GRADLE_VERSION}" --no-git-tag-version --allow-same-version \
    && npx vsce package --no-dependencies --out /tmp/vscode-spotless-gradle.vsix

# CodeRunner's own editor extension: attaches the Java debugger to Debug runs.
# See docs/decisions/045-sim-debugging.md.
FROM node:24-slim AS coderunner-debug-builder

COPY containers/code/coderunner-debug/ /src/
WORKDIR /src
RUN npx --yes esbuild@0.28.2 src/extension.ts --bundle --platform=node --format=cjs \
       --external:vscode --tsconfig-raw={} --outfile=dist/extension.js \
    && npx --yes @vscode/vsce@4.1.1 package --no-dependencies --skip-license \
       --allow-missing-repository --out /tmp/coderunner-debug.vsix

# LinuxServer publishes the editor on Ubuntu 24.04 only. WPILib 2027's native
# libraries need glibc 2.41, so its editor and services are copied onto
# LinuxServer's 26.04 base below. See docs/decisions/054-wpilib-2027.md.
FROM linuxserver/vscodium-web:1.143.17232-ls53 AS editor

# LinuxServer's VSCodium build points webviews at a stale VS Code CDN bundle.
# Move them to the upstream commit VSCodium 1.143 was built from (1.143.1); the
# stale bundle cannot load vscode-resource streams. That commit is published as
# a stable build, so the CDN path changes along with the revision.
ARG VSCODE_WEBVIEW_COMMIT=e646868227c3e3a9e3f24277c8c7220be42c0be7
RUN VSCODE_PRODUCT_PATHS="/app/vscodium-web/product.json /app/vscodium-web/out" \
    && STALE_WEBVIEW_COMMIT=ef65ac1ba57f57f2a3961bfe94aa20481caca4c6 \
    && test "$(grep -rhoF "${STALE_WEBVIEW_COMMIT}" ${VSCODE_PRODUCT_PATHS} | wc -l)" -eq 8 \
    && grep -rlF "${STALE_WEBVIEW_COMMIT}" ${VSCODE_PRODUCT_PATHS} \
        | xargs sed -i -e "s#insider/${STALE_WEBVIEW_COMMIT}#stable/${VSCODE_WEBVIEW_COMMIT}#g" \
                       -e "s/${STALE_WEBVIEW_COMMIT}/${VSCODE_WEBVIEW_COMMIT}/g" \
    && test "$(grep -rhoF "${STALE_WEBVIEW_COMMIT}" ${VSCODE_PRODUCT_PATHS} | wc -l)" -eq 0 \
    && test "$(grep -rhoF "stable/${VSCODE_WEBVIEW_COMMIT}" ${VSCODE_PRODUCT_PATHS} | wc -l)" -eq 7

# The secondary sidebar opens by default, empty (it is meant for AI chat), and
# takes a third of the editor. Change the default here: machine settings load
# after the layout is drawn.
RUN WORKBENCH=/app/vscodium-web/out/vs/code/browser/workbench/workbench.js \
    && SIDEBAR_DEFAULT='\("workbench.secondarySideBar.defaultVisibility":{type:"string",enum:\[[^]]*\],default:\)' \
    && test "$(grep -o "${SIDEBAR_DEFAULT}\"visibleInWorkspace\"" "${WORKBENCH}" | wc -l)" -eq 1 \
    && sed -i "s/${SIDEBAR_DEFAULT}\"visibleInWorkspace\"/\1\"hidden\"/" "${WORKBENCH}" \
    && test "$(grep -o "${SIDEBAR_DEFAULT}\"hidden\"" "${WORKBENCH}" | wc -l)" -eq 1

# V2 merged code container
# Layers VSCodium + JDK 25 + Gradle/WPILib cache + FRC extensions on
# LinuxServer's Ubuntu base, which provides s6-overlay, the abc user and
# PUID/PGID support. See docs/decisions/017-linuxserver-base-migration.md and
# docs/decisions/036-vscodium-web-migration.md
FROM ghcr.io/linuxserver/baseimage-ubuntu:resolute-97fbe2d0-ls39

ENV HOME=/config

# ── System dependencies ────────────────────────────────────────────────
# git through sudo are what LinuxServer's vscodium-web image installs.
# procps is needed for sim scripts (pkill/pgrep).
RUN apt-get update -qq \
    && apt-get install -y --no-install-recommends \
        git libatomic1 nano net-tools sudo \
        jq procps wget \
    && rm -rf /var/lib/apt/lists/*

# ── Editor ─────────────────────────────────────────────────────────────
COPY --from=editor /app/vscodium-web /app/vscodium-web
COPY --from=editor /etc/s6-overlay/s6-rc.d/init-vscodium-web /etc/s6-overlay/s6-rc.d/init-vscodium-web
COPY --from=editor /etc/s6-overlay/s6-rc.d/svc-vscodium-web /etc/s6-overlay/s6-rc.d/svc-vscodium-web
COPY --from=editor /etc/s6-overlay/s6-rc.d/init-config-end/dependencies.d/init-vscodium-web /etc/s6-overlay/s6-rc.d/init-config-end/dependencies.d/init-vscodium-web
COPY --from=editor \
    /etc/s6-overlay/s6-rc.d/user/contents.d/init-vscodium-web \
    /etc/s6-overlay/s6-rc.d/user/contents.d/svc-vscodium-web \
    /etc/s6-overlay/s6-rc.d/user/contents.d/

# ── GitHub CLI (gh) ────────────────────────────────────────────────────
# Installed from GitHub's apt repo. Student auth (gh auth login) persists in
# ~/.config/gh under HOME=/config, which is the per-workspace bind mount.
RUN mkdir -p -m 755 /etc/apt/keyrings \
    && wget -qO- https://cli.github.com/packages/githubcli-archive-keyring.gpg \
        > /etc/apt/keyrings/githubcli-archive-keyring.gpg \
    && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
        > /etc/apt/sources.list.d/github-cli.list \
    && apt-get update -qq \
    && apt-get install -y --no-install-recommends gh \
    && rm -rf /var/lib/apt/lists/*

# ── JDK (Adoptium Temurin) ────────────────────────────────────────────
# One JDK runs robot code, Gradle and the Java language server.
# TARGETARCH (amd64/arm64, set by buildx) picks the Temurin arch classifier.
ARG TARGETARCH
ARG JDK25_VERSION=25.0.5.1+2

RUN case "${TARGETARCH}" in \
        amd64) JDK_ARCH=x64 ;; \
        arm64) JDK_ARCH=aarch64 ;; \
        *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && mkdir -p /usr/lib/jvm \
    && JDK25_TAG="jdk-$(echo "${JDK25_VERSION}" | sed 's/+/%2B/')" \
    && JDK25_FILE="OpenJDK25U-jdk_${JDK_ARCH}_linux_hotspot_$(echo "${JDK25_VERSION}" | tr + _).tar.gz" \
    && wget -q "https://github.com/adoptium/temurin25-binaries/releases/download/${JDK25_TAG}/${JDK25_FILE}" -O /tmp/jdk25.tar.gz \
    && tar xzf /tmp/jdk25.tar.gz -C /usr/lib/jvm \
    && rm /tmp/jdk25.tar.gz \
    && ln -s "/usr/lib/jvm/jdk-${JDK25_VERSION}" /usr/lib/jvm/jdk-25

ENV JAVA_HOME=/usr/lib/jvm/jdk-25
ENV JDK_HOME=/usr/lib/jvm/jdk-25
ENV PATH="${JAVA_HOME}/bin:${PATH}"

RUN java -version

# ── Scripts ────────────────────────────────────────────────────────────
COPY containers/code/start-sim.sh containers/code/run-sim.sh containers/code/stop-sim.sh /usr/local/bin/
COPY containers/code/reconcile-extensions.sh /usr/local/bin/reconcile-frc-extensions
COPY containers/code/seed-gradle-cache.sh /usr/local/bin/seed-frc-gradle-cache
COPY containers/code/sim-headless.init.gradle containers/code/vscode-settings.jq /usr/local/share/frc/

RUN chmod +x /usr/local/bin/start-sim.sh /usr/local/bin/run-sim.sh /usr/local/bin/stop-sim.sh \
             /usr/local/bin/reconcile-frc-extensions /usr/local/bin/seed-frc-gradle-cache

# ── s6-overlay service definitions (additive to upstream) ─────────────
# Adds init-frc-setup oneshot and overrides svc-vscodium-web run script.
COPY containers/code/root/ /
RUN chmod +x /etc/s6-overlay/s6-rc.d/init-frc-setup/run \
             /etc/s6-overlay/s6-rc.d/svc-vscodium-web/run

# ── Download and install VS Code extensions ────────────────────────────
ARG REDHAT_JAVA_VERSION=1.59.0
ARG WPILIB_EXT_VERSION=2027.1.1-beta-1
ARG JAVA_DEBUG_VERSION=0.60.1
ARG JAVA_TEST_VERSION=0.47.0
ARG MAVEN_VERSION=0.45.3
ARG GRADLE_VERSION=3.18.0
ARG JAVA_DEPS_VERSION=0.27.7
ARG JAVA_PACK_VERSION=0.31.2
ARG SPOTLESS_GRADLE_VERSION
ARG CODERUNNER_DEBUG_VERSION=0.1.2

# Download pinned Open VSX and GitHub Release artifacts. Spotless is copied
# from the pinned-source builder above.
RUN mkdir -p /tmp/exts \
    && wget -q "https://open-vsx.org/api/redhat/java/${REDHAT_JAVA_VERSION}/file/redhat.java-${REDHAT_JAVA_VERSION}.vsix" \
       -O /tmp/exts/redhat.java.vsix \
    && wget -q "https://github.com/wpilibsuite/vscode-wpilib/releases/download/v${WPILIB_EXT_VERSION}/vscode-wpilib-${WPILIB_EXT_VERSION}.vsix" \
       -O /tmp/exts/vscode-wpilib.vsix \
    && wget -q "https://open-vsx.org/api/vscjava/vscode-java-debug/${JAVA_DEBUG_VERSION}/file/vscjava.vscode-java-debug-${JAVA_DEBUG_VERSION}.vsix" \
       -O /tmp/exts/vscode-java-debug.vsix \
    && wget -q "https://open-vsx.org/api/vscjava/vscode-java-test/${JAVA_TEST_VERSION}/file/vscjava.vscode-java-test-${JAVA_TEST_VERSION}.vsix" \
       -O /tmp/exts/vscode-java-test.vsix \
    && wget -q "https://open-vsx.org/api/vscjava/vscode-maven/${MAVEN_VERSION}/file/vscjava.vscode-maven-${MAVEN_VERSION}.vsix" \
       -O /tmp/exts/vscode-maven.vsix \
    && wget -q "https://open-vsx.org/api/vscjava/vscode-gradle/${GRADLE_VERSION}/file/vscjava.vscode-gradle-${GRADLE_VERSION}.vsix" \
       -O /tmp/exts/vscode-gradle.vsix \
    && wget -q "https://open-vsx.org/api/vscjava/vscode-java-dependency/${JAVA_DEPS_VERSION}/file/vscjava.vscode-java-dependency-${JAVA_DEPS_VERSION}.vsix" \
       -O /tmp/exts/vscode-java-dependency.vsix \
    && wget -q "https://open-vsx.org/api/vscjava/vscode-java-pack/${JAVA_PACK_VERSION}/file/vscjava.vscode-java-pack-${JAVA_PACK_VERSION}.vsix" \
       -O /tmp/exts/vscode-java-pack.vsix

COPY --from=spotless-builder /tmp/vscode-spotless-gradle.vsix /tmp/exts/vscode-spotless-gradle.vsix
COPY --from=coderunner-debug-builder /tmp/coderunner-debug.vsix /tmp/exts/coderunner-debug.vsix

# Do not resolve extension packs or dependencies from the gallery; every required
# Java extension is installed explicitly below.
RUN mkdir -p /opt/frc-extensions-cache \
    && /app/vscodium-web/bin/codium-server \
                     --do-not-include-pack-dependencies \
                     --install-extension /tmp/exts/redhat.java.vsix \
                     --install-extension /tmp/exts/vscode-wpilib.vsix \
                     --install-extension /tmp/exts/vscode-java-debug.vsix \
                     --install-extension /tmp/exts/vscode-java-test.vsix \
                     --install-extension /tmp/exts/vscode-maven.vsix \
                     --install-extension /tmp/exts/vscode-gradle.vsix \
                     --install-extension /tmp/exts/vscode-java-dependency.vsix \
                     --install-extension /tmp/exts/vscode-java-pack.vsix \
                     --install-extension /tmp/exts/vscode-spotless-gradle.vsix \
                     --install-extension /tmp/exts/coderunner-debug.vsix \
                     --extensions-dir /opt/frc-extensions-cache \
    && jq -e \
       --argjson expected '["redhat.java@'"${REDHAT_JAVA_VERSION}"'","wpilibsuite.vscode-wpilib@'"${WPILIB_EXT_VERSION}"'","vscjava.vscode-java-debug@'"${JAVA_DEBUG_VERSION}"'","vscjava.vscode-java-test@'"${JAVA_TEST_VERSION}"'","vscjava.vscode-maven@'"${MAVEN_VERSION}"'","vscjava.vscode-gradle@'"${GRADLE_VERSION}"'","vscjava.vscode-java-dependency@'"${JAVA_DEPS_VERSION}"'","vscjava.vscode-java-pack@'"${JAVA_PACK_VERSION}"'","richardwillis.vscode-spotless-gradle@'"${SPOTLESS_GRADLE_VERSION}"'","coderunner.coderunner-debug@'"${CODERUNNER_DEBUG_VERSION}"'"]' \
       'length == ($expected | length) and all(.[]; .metadata.source == "vsix" and .metadata.pinned == true) and ([.[] | "\(.identifier.id)@\(.version)"] | sort) == ($expected | sort)' \
       /opt/frc-extensions-cache/extensions.json > /dev/null \
    && rm -rf /tmp/exts

# ── Bundled lesson catalog ────────────────────────────────────────────
# Baked into the image so bundled module loads copy locally (no network).
COPY --chown=abc:abc catalog/ /opt/frc-catalog/

# ── Gradle / WPILib cache priming ─────────────────────────────────────
# Prime directly into the cache path shipped in the final image. Keeping the
# build, cleanup, and alias in one layer prevents the cache and template build
# output from being retained in earlier layers. The cache ID tells existing
# workspaces when their own copy is out of date (seed-gradle-cache.sh).
ENV GRADLE_USER_HOME=/config/.gradle
RUN mkdir -p /opt/frc-gradle-cache /workspace \
    && chown -R abc:abc /opt/frc-gradle-cache /workspace

# WPILib projects use permwrapper/dists; other Gradle projects use wrapper/dists.
# Gradle keys distributions by URL, so both paths can share the primed cache.
USER abc
WORKDIR /workspace
RUN cp -a /opt/frc-catalog/modules/robot-starter /workspace/template \
    && cd /workspace/template \
    && chmod +x gradlew \
    && GRADLE_USER_HOME=/opt/frc-gradle-cache ./gradlew --no-daemon --console=plain \
        --init-script /usr/local/share/frc/sim-headless.init.gradle build simulateExternalJava installDist \
    && GRADLE_USER_HOME=/opt/frc-gradle-cache ./gradlew --no-daemon --stop \
    && cat build.gradle gradle/wrapper/gradle-wrapper.properties vendordeps/*.json \
        | sha256sum | cut -d' ' -f1 > /opt/frc-gradle-cache/.coderunner-cache-id \
    && cd /workspace \
    && rm -rf /workspace/template \
    && test ! -e /opt/frc-gradle-cache/wrapper \
    && ln -s permwrapper /opt/frc-gradle-cache/wrapper

USER root

# ── License notices ───────────────────────────────────────────────────
# This image redistributes VSCodium reh-web, Temurin, WPILib, and the bundled
# extensions; the BSD-3-Clause components require their notice to accompany
# the distribution. Placed after the Gradle priming so notice edits don't
# invalidate that layer.
COPY LICENSE THIRD_PARTY_NOTICES.md /usr/share/coderunner/

# ── Runtime defaults ──────────────────────────────────────────────────
RUN mkdir -p /workspace/project \
    && chown -R abc:abc /workspace

WORKDIR /workspace/project

EXPOSE 3000 3300 5810
