Pod::Spec.new do |s|
  s.name = 'SoriStreaming'
  s.version = '1.0.0'
  s.summary = 'Loopback audio segment transport for Sori'
  s.description = 'Serves the local playback cache to the native audio engine'
  s.author = 'Sori'
  s.homepage = 'https://github.com/omarpulidom/sori'
  s.license = { :type => 'MIT' }
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { :git => 'https://github.com/omarpulidom/sori.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
