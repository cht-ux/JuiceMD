.PHONY: build app app-universal dmg run test win-lint win-test win-icon clean

ARCH := arm64
VERSION := 1.1.0
APP_PATH := dist/JuiceMD.app
CACHE_BASE := /tmp/juicemd-build-cache
SPM_ENV := CLANG_MODULE_CACHE_PATH=$(CACHE_BASE)/modcache SWIFT_MODULECACHE_PATH=$(CACHE_BASE)/modcache TMPDIR=$(CACHE_BASE)/tmp
SPM_FLAGS := --disable-sandbox --arch $(ARCH) --cache-path $(CACHE_BASE)/spm/cache --config-path $(CACHE_BASE)/spm/config --security-path $(CACHE_BASE)/spm/security --manifest-cache local -Xswiftc -module-cache-path -Xswiftc $(CACHE_BASE)/modcache

build:
	mkdir -p $(CACHE_BASE)/modcache $(CACHE_BASE)/tmp $(CACHE_BASE)/spm
	$(SPM_ENV) swift build $(SPM_FLAGS)

app:
	chmod +x scripts/build_app.sh
	VERSION=$(VERSION) ARCH=$(ARCH) ./scripts/build_app.sh

app-universal:
	chmod +x scripts/build_app.sh
	VERSION=$(VERSION) ARCH=universal ./scripts/build_app.sh

dmg:
	chmod +x scripts/build_app.sh
	VERSION=$(VERSION) ARCH=universal DMG=1 ./scripts/build_app.sh

run: app
	open "$(APP_PATH)"

test:
	mkdir -p $(CACHE_BASE)/modcache $(CACHE_BASE)/tmp $(CACHE_BASE)/spm
	$(SPM_ENV) swift test $(SPM_FLAGS)

win-lint:
	node windows/scripts/check-syntax.js

win-test:
	node --test windows/test/core.test.js

win-icon:
	node windows/scripts/generate-win-icon.js windows/build/icon.ico

clean:
	swift package clean
	rm -rf dist .build windows/dist windows/build
