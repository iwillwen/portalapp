require 'xcodeproj'
p = Xcodeproj::Project.new('Portal.xcodeproj')
source = p.main_group.new_file('Portal.swift')
brand = p.main_group.new_file('Brand.xcassets')
[:ios,:osx].each do |os|
  mac = os == :osx
  name = mac ? 'PortalMac' : 'PortalPhone'
  version = mac ? '14.0' : '18.0'
  app, ext = [:application,:app_extension].map do |kind|
    share = kind == :app_extension
    target = p.new_target(kind,name+(share ? 'Share' : ''),os,version)
    target.add_file_references([source])
    target.resources_build_phase.add_file_reference(brand)
    target.resources_build_phase.add_file_reference(p.main_group.new_file('Assets.xcassets')) unless mac || share
    target.build_configurations.each do |c|
      c.build_settings.merge!({
        'PRODUCT_BUNDLE_IDENTIFIER'=>"link.portalapp.#{name}"+(share ? '.Share' : ''),
        'ARCHS'=>'arm64', 'SWIFT_OBJC_BRIDGING_HEADER'=>'Portal.h',
        'LIBRARY_SEARCH_PATHS'=>'$(SRCROOT)/build/core/$(PLATFORM_NAME)',
        'OTHER_LDFLAGS'=>'-lportal -framework Security -framework SystemConfiguration -liconv -lresolv',
        'ENABLE_INCOMING_NETWORK_CONNECTIONS'=>'YES',
        'SWIFT_VERSION'=>'5.0', 'GENERATE_INFOPLIST_FILE'=>'YES',
        'INFOPLIST_KEY_CFBundleDisplayName'=>'Portal',
        'INFOPLIST_KEY_NSLocalNetworkUsageDescription'=>'Connect to your chosen device over Wi-Fi.',
        'CURRENT_PROJECT_VERSION'=>'1','MARKETING_VERSION'=>'0.1',
        'SWIFT_ACTIVE_COMPILATION_CONDITIONS'=>share ? 'SHARE' : 'HOST',
        'ENABLE_APP_SANDBOX'=>'YES','ENABLE_OUTGOING_NETWORK_CONNECTIONS'=>'YES',
        'TARGETED_DEVICE_FAMILY'=>mac ? '6' : '1,2'
      })
      c.build_settings['CODE_SIGN_ENTITLEMENTS']='PortalName.entitlements' unless mac
      c.build_settings['INFOPLIST_FILE']=share ? name+'.plist' : name+'Host.plist'
      c.build_settings['INFOPLIST_KEY_UILaunchScreen_Generation']='YES' unless mac || share
    end
    target
  end
  info={'NSExtensionPointIdentifier'=>'com.apple.share-services',
        'NSExtensionPrincipalClass'=>'$(PRODUCT_MODULE_NAME).ShareController',
        'NSExtensionAttributes'=>{'NSExtensionActivationRule'=>{
          'NSExtensionActivationSupportsText'=>true,
          'NSExtensionActivationSupportsImageWithMaxCount'=>500,
          'NSExtensionActivationSupportsMovieWithMaxCount'=>500,
          'NSExtensionActivationSupportsFileWithMaxCount'=>500,
          'NSExtensionActivationSupportsWebURLWithMaxCount'=>500}}}
  base={'NSBonjourServices'=>['_portal._tcp.'],'NSLocalNetworkUsageDescription'=>'Find nearby Portal devices and transfer files directly.'}
  base.merge!({'UIFileSharingEnabled'=>true,'LSSupportsOpeningDocumentsInPlace'=>true}) unless mac
  Xcodeproj::Plist.write_to_path(base.merge({'NSExtension'=>info}),name+'.plist')
  base['NSCameraUsageDescription']='扫描另一台设备上的 Portal 二维码。' unless mac
  Xcodeproj::Plist.write_to_path(base,name+'Host.plist')
  app.add_dependency(ext)
  phase=app.new_copy_files_build_phase('Embed extensions')
  phase.symbol_dst_subfolder_spec=:plug_ins
  phase.add_file_reference(ext.product_reference)
end
catalog=p.main_group.new_file('../android/src/main/assets/portal-strings.json')
info=p.main_group.new_variant_group('InfoPlist.strings')
%w[en zh-Hans zh-Hant].each do |lang|
  f=info.new_file("#{lang}.lproj/InfoPlist.strings")
  f.name=lang
  p.root_object.known_regions << lang unless p.root_object.known_regions.include?(lang)
end
p.targets.each do |t|
  t.resources_build_phase.add_file_reference(catalog)
  t.resources_build_phase.add_file_reference(info)
end
p.save
