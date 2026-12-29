import type {PluginConfig} from '../../shared/pluginConfig.ts'
/** Explicit mode, never a catch-and-ignore for locked vaults or corrupt configuration. */
/** 启动这个插件要不要先拿密钥柜租约。
 *  只有「全是可选字段（且没有密钥字段）、而且用户什么都没存过」时不用——这时给插件的配置就是空对象 `{}`，没有任何东西要解密，
 *  密钥柜锁着也不该让插件起不来（自媒体助手的宣发功能本来不需要任何配置，知识库目录只是可选加项）。
 *  有必填字段、带密钥字段、或存过值：一律走原来的路（缺必填项要报「先配置」，存过的要解密才能交给插件）。 */
export function configurationNeedsVault(config:PluginConfig,hasStored:boolean):boolean{
 if(hasStored)return true
 return config.fields.some(f=>f.required||f.type==='secret')
}
export function startupConfiguration<T>(config:PluginConfig|undefined,connect:()=>T):T|undefined{
 if(!config||config.startup==='deferred')return undefined
 return connect()
}
