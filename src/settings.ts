import { App, PluginSettingTab, Setting, Notice, TFolder, TextComponent, SliderComponent } from "obsidian";
import KnowledgeMapPlugin from "./main";
import { t } from "./i18n";
import { CachePrecision, EmbeddingMode, LocaleMode } from "./types";

export class KnowledgeMapSettingTab extends PluginSettingTab {
	private plugin: KnowledgeMapPlugin;

	constructor(app: App, plugin: KnowledgeMapPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass("knowledge-map-settings");

		const i18n = t(this.plugin.settings.locale);

		// Header
		new Setting(containerEl).setName(i18n.settings_title).setHeading();

		// Language Selector
		new Setting(containerEl)
			.setName(i18n.lang_name)
			.setDesc(i18n.lang_desc)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("auto", i18n.lang_auto)
					.addOption("zh", i18n.lang_zh)
					.addOption("en", i18n.lang_en)
					.setValue(this.plugin.settings.locale)
					.onChange(async (val) => {
						this.plugin.settings.locale = val as LocaleMode;
						await this.plugin.saveSettings();
						this.display(); // Re-render in the new language
					});
			});

		// Section 1: Topography Engine
		new Setting(containerEl).setName(i18n.sec_engine).setHeading();

		new Setting(containerEl)
			.setName(i18n.mode_name)
			.setDesc(i18n.mode_desc)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("openai-api", i18n.opt_api)
					.addOption("local-path", i18n.opt_local)
					.setValue(this.plugin.settings.embeddingMode)
					.onChange(async (val) => {
						this.plugin.settings.embeddingMode = val as EmbeddingMode;
						await this.plugin.saveSettings();
						this.display();
					});
			});

		if (this.plugin.settings.embeddingMode === "local-path") {
			new Setting(containerEl)
				.setName(i18n.local_path_name)
				.setDesc(i18n.local_path_desc)
				.addText((text) => {
					text
						.setPlaceholder(i18n.local_path_holder)
						.setValue(this.plugin.settings.localModelPath)
						.onChange(async (val) => {
							this.plugin.settings.localModelPath = val.trim();
							await this.plugin.saveSettings();
						});
				});
		} else {
			new Setting(containerEl)
				.setName(i18n.api_url_name)
				.setDesc(i18n.api_url_desc)
				.addText((text) => {
					text
						.setPlaceholder("https://api.openai.com/v1")
						.setValue(this.plugin.settings.apiBaseUrl)
						.onChange(async (val) => {
							this.plugin.settings.apiBaseUrl = val.trim();
							await this.plugin.saveSettings();
						});
				});

			new Setting(containerEl)
				.setName(i18n.api_key_name)
				.setDesc(i18n.api_key_desc)
				.addText((text) => {
					text
						.setPlaceholder("sk-...")
						.setValue(this.plugin.settings.apiKey)
						.onChange(async (val) => {
							this.plugin.settings.apiKey = val.trim();
							await this.plugin.saveSettings();
						});
				});

			new Setting(containerEl)
				.setName(i18n.model_name)
				.setDesc(i18n.model_desc)
				.addText((text) => {
					text
						.setPlaceholder("text-embedding-3-small")
						.setValue(this.plugin.settings.embeddingModelName)
						.onChange(async (val) => {
							this.plugin.settings.embeddingModelName = val.trim();
							await this.plugin.saveSettings();
						});
				});
		}

		new Setting(containerEl)
			.setName(i18n.test_name)
			.setDesc(i18n.test_desc)
			.addButton((btn) => {
				btn.setButtonText(i18n.test_btn).onClick(async () => {
					btn.setDisabled(true);
					btn.setButtonText(i18n.test_testing);
					const res = await this.plugin.embeddingService.testConnection();
					btn.setDisabled(false);
					btn.setButtonText(i18n.test_btn);
					if (res.success) {
						new Notice(`✅ ${res.message}`);
					} else {
						new Notice(`❌ ${res.message}`, 6000);
					}
				});
			});

		// Section 2: Peak Naming
		new Setting(containerEl)
			.setName(i18n.sec_peak)
			.setDesc(i18n.sec_peak_desc)
			.setHeading();

		new Setting(containerEl)
			.setName(i18n.llm_url_name)
			.setDesc(i18n.llm_url_desc)
			.addText((text) => {
				text
					.setPlaceholder("https://api.openai.com/v1")
					.setValue(this.plugin.settings.llmBaseUrl)
					.onChange(async (val) => {
						this.plugin.settings.llmBaseUrl = val.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(i18n.llm_key_name)
			.setDesc(i18n.llm_key_desc)
			.addText((text) => {
				text
					.setPlaceholder("sk-...")
					.setValue(this.plugin.settings.llmApiKey)
					.onChange(async (val) => {
						this.plugin.settings.llmApiKey = val.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(i18n.llm_model_name)
			.setDesc(i18n.llm_model_desc)
			.addText((text) => {
				text
					.setPlaceholder("gpt-4o-mini / deepseek-chat")
					.setValue(this.plugin.settings.llmModelName)
					.onChange(async (val) => {
						this.plugin.settings.llmModelName = val.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(i18n.test_name)
			.setDesc(i18n.test_desc)
			.addButton((btn) => {
				btn.setButtonText(i18n.test_btn).onClick(async () => {
					btn.setDisabled(true);
					btn.setButtonText(i18n.test_testing);
					const res = await this.plugin.llmSynthesizer.testConnection();
					btn.setDisabled(false);
					btn.setButtonText(i18n.test_btn);
					if (res.success) {
						new Notice(`✅ ${res.message}`, 5000);
					} else {
						new Notice(`❌ ${res.message}`, 7000);
					}
				});
			});

		// Section 3: Scan Scope
		new Setting(containerEl).setName(i18n.sec_scan).setHeading();

		new Setting(containerEl)
			.setName(i18n.ignore_name)
			.setDesc(i18n.ignore_desc)
			.addText((text) => {
				text
					.setPlaceholder(i18n.ignore_holder)
					.setValue(this.plugin.settings.excludedFolders)
					.onChange(async (val) => {
						this.plugin.settings.excludedFolders = val;
						await this.plugin.saveSettings();
					});
			});

		// Quick folder selector from the current vault
		const allFolders = this.app.vault
			.getAllLoadedFiles()
			.filter((f): f is TFolder => f instanceof TFolder && f.path !== "/")
			.map((f) => f.path)
			.sort((a, b) => a.localeCompare(b));

		if (allFolders.length > 0) {
			let selectedFolder = allFolders[0];
			new Setting(containerEl)
				.setName(i18n.ignore_quick_add_name)
				.setDesc(i18n.ignore_quick_add_desc)
				.addDropdown((dropdown) => {
					for (const folder of allFolders) {
						dropdown.addOption(folder, folder);
					}
					dropdown.setValue(selectedFolder);
					dropdown.onChange((val) => {
						selectedFolder = val;
					});
				})
				.addButton((btn) => {
					btn.setButtonText(i18n.ignore_quick_add_btn).onClick(async () => {
						const current = this.plugin.settings.excludedFolders
							.split(/[,，\n]+/)
							.map((s) => s.trim().replace(/^\/+|\/+$/g, ""))
							.filter(Boolean);
						if (!current.includes(selectedFolder)) {
							current.push(selectedFolder);
							this.plugin.settings.excludedFolders = current.join(", ");
							await this.plugin.saveSettings();
							new Notice(`${i18n.ignore_added_notice}: ${selectedFolder}`);
							this.display();
						} else {
							new Notice(`${selectedFolder} ${i18n.ignore_already_exists}`);
						}
					});
				});
		}

		let sampleTextComponent: TextComponent | null = null;
		let sampleSliderComponent: SliderComponent | null = null;

		new Setting(containerEl)
			.setName(i18n.sample_name)
			.setDesc(i18n.sample_desc)
			.addSlider((slider) => {
				sampleSliderComponent = slider;
				slider
					.setLimits(100, 2000, 50)
					.setValue(Math.min(2000, Math.max(100, this.plugin.settings.maxCharsPerNote)))
					.setDynamicTooltip()
					.onChange(async (val) => {
						this.plugin.settings.maxCharsPerNote = val;
						await this.plugin.saveSettings();
						if (sampleTextComponent) {
							sampleTextComponent.setValue(String(val));
						}
					});
			})
			.addText((text) => {
				sampleTextComponent = text;
				text
					.setValue(String(this.plugin.settings.maxCharsPerNote))
					.onChange(async (val) => {
						const num = parseInt(val);
						if (!isNaN(num) && num >= 50 && num <= 5000) {
							this.plugin.settings.maxCharsPerNote = num;
							await this.plugin.saveSettings();
							if (sampleSliderComponent && num <= 2000) {
								sampleSliderComponent.setValue(Math.max(100, num));
							}
						}
					});
			});

		// Section 4: Interaction
		new Setting(containerEl).setName(i18n.sec_interaction).setHeading();

		new Setting(containerEl)
			.setName(i18n.radar_toggle_name)
			.setDesc(i18n.radar_toggle_desc)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.settings.autoLocateActiveNote)
					.onChange(async (val) => {
						this.plugin.settings.autoLocateActiveNote = val;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(i18n.time_slider_toggle_name)
			.setDesc(i18n.time_slider_toggle_desc)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.settings.showTimeSlider)
					.onChange(async (val) => {
						this.plugin.settings.showTimeSlider = val;
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName(i18n.time_field_name)
			.setDesc(i18n.time_field_desc)
			.addText((text) => {
				text
					.setPlaceholder("date")
					.setValue(this.plugin.settings.timeFrontmatterKey)
					.onChange(async (val) => {
						this.plugin.settings.timeFrontmatterKey = val.trim();
						await this.plugin.saveSettings();
					});
			});

		// Section 5: Data Storage
		new Setting(containerEl).setName(i18n.sec_data).setHeading();

		new Setting(containerEl)
			.setName(i18n.cache_precision_name)
			.setDesc(i18n.cache_precision_desc)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("int8", i18n.cache_precision_int8)
					.addOption("float16", i18n.cache_precision_float16)
					.setValue(this.plugin.settings.cachePrecision)
					.onChange(async (val) => {
						this.plugin.settings.cachePrecision = val as CachePrecision;
						this.plugin.cacheManager.setDefaultPrecision(this.plugin.settings.cachePrecision);
						await this.plugin.saveSettings();
					});
			});

		const cacheSetting = new Setting(containerEl)
			.setName(i18n.cache_name)
			.setDesc(
				this.plugin.cacheManager.isLoaded()
					? i18n.cache_desc(this.plugin.cacheManager.size())
					: i18n.cache_desc_unloaded
			)
			.addButton((btn) => {
				btn
					.setButtonText(i18n.clear_btn)
					.setWarning()
					.onClick(async () => {
						await this.plugin.cacheManager.clear();
						new Notice(i18n.clear_notice);
						this.display();
					});
			});

		if (!this.plugin.cacheManager.isLoaded()) {
			void this.plugin.ensureCacheLoaded().then(() => {
				if (cacheSetting.settingEl.isConnected) {
					cacheSetting.setDesc(i18n.cache_desc(this.plugin.cacheManager.size()));
				}
			});
		}
	}
}
