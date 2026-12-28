import {
	App,
	ButtonComponent,
	Notice,
	PluginSettingTab,
	Setting,
	SettingDefinitionGroup,
	SettingDefinitionItem,
	SliderComponent,
	TFolder,
	TextComponent,
} from "obsidian";
import KnowledgeMapPlugin from "./main";
import { t } from "./i18n";
import { CachePrecision, EmbeddingMode, EmbeddingStrategy, LocaleMode } from "./types";

type I18nStrings = ReturnType<typeof t>;

type DestructiveButton = {
	setDestructive?: () => ButtonComponent;
};

type DeclarativeSettingTab = {
	update?: () => void;
	settingItems?: unknown[];
};

function markDestructiveButton(btn: ButtonComponent): void {
	const maybeDestructive = btn as unknown as DestructiveButton;
	if (typeof maybeDestructive.setDestructive === "function") {
		maybeDestructive.setDestructive();
	} else {
		btn.buttonEl.addClass("mod-warning");
	}
}

export class KnowledgeMapSettingTab extends PluginSettingTab {
	private plugin: KnowledgeMapPlugin;

	constructor(app: App, plugin: KnowledgeMapPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		this.renderLegacySettings();
	}

	private refreshSettingsView(): void {
		const declarativeTab = this as unknown as DeclarativeSettingTab;
		if (
			typeof declarativeTab.update === "function" &&
			Array.isArray(declarativeTab.settingItems) &&
			declarativeTab.settingItems.length > 0
		) {
			declarativeTab.update();
			return;
		}
		this.renderLegacySettings();
	}

	private getVaultFolders(): string[] {
		return this.app.vault
			.getAllLoadedFiles()
			.filter((f): f is TFolder => f instanceof TFolder && f.path !== "/")
			.map((f) => f.path)
			.sort((a, b) => a.localeCompare(b));
	}

	private configureLanguageSetting(setting: Setting, i18n: I18nStrings): void {
		setting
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
						this.refreshSettingsView();
					});
			});
	}

	private configureEmbeddingModeSetting(setting: Setting, i18n: I18nStrings): void {
		setting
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
						this.refreshSettingsView();
					});
			});
	}

	private configureTextSetting(
		setting: Setting,
		name: string,
		desc: string,
		placeholder: string,
		getValue: () => string,
		setValue: (val: string) => void,
		trim = true
	): void {
		setting
			.setName(name)
			.setDesc(desc)
			.addText((text) => {
				text
					.setPlaceholder(placeholder)
					.setValue(getValue())
					.onChange(async (val) => {
						setValue(trim ? val.trim() : val);
						await this.plugin.saveSettings();
					});
			});
	}

	private configureEmbeddingTestSetting(setting: Setting, i18n: I18nStrings): void {
		setting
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
	}

	private configureLlmTestSetting(setting: Setting, i18n: I18nStrings): void {
		setting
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
	}

	private configureQuickAddFolderSetting(setting: Setting, allFolders: string[], i18n: I18nStrings): void {
		if (allFolders.length === 0) return;
		let selectedFolder = allFolders[0];
		setting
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
						this.refreshSettingsView();
					} else {
						new Notice(`${selectedFolder} ${i18n.ignore_already_exists}`);
					}
				});
			});
	}

	private configureStrategySetting(setting: Setting, i18n: I18nStrings): void {
		setting
			.setName(i18n.strategy_name)
			.setDesc(i18n.strategy_desc)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("section-pooling", i18n.strategy_pooling)
					.addOption("single-pass", i18n.strategy_single)
					.setValue(this.plugin.settings.embeddingStrategy ?? "section-pooling")
					.onChange(async (val) => {
						this.plugin.settings.embeddingStrategy = val as EmbeddingStrategy;
						await this.plugin.saveSettings();
					});
			});
	}

	private configureSampleSetting(setting: Setting, i18n: I18nStrings): void {
		let sampleTextComponent: TextComponent | null = null;
		let sampleSliderComponent: SliderComponent | null = null;

		setting
			.setName(i18n.sample_name)
			.setDesc(i18n.sample_desc)
			.addSlider((slider) => {
				sampleSliderComponent = slider;
				slider
					.setLimits(100, 2000, 50)
					.setValue(Math.min(2000, Math.max(100, this.plugin.settings.maxCharsPerNote)))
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
	}

	private configureToggleSetting(
		setting: Setting,
		name: string,
		desc: string,
		getValue: () => boolean,
		setValue: (val: boolean) => void
	): void {
		setting
			.setName(name)
			.setDesc(desc)
			.addToggle((toggle) => {
				toggle
					.setValue(getValue())
					.onChange(async (val) => {
						setValue(val);
						await this.plugin.saveSettings();
					});
			});
	}

	private configureViewModeSetting(setting: Setting, i18n: I18nStrings): void {
		setting
			.setName(i18n.default_view_mode_name)
			.setDesc(i18n.default_view_mode_desc)
			.addDropdown((dropdown) => {
				dropdown
					.addOption("2d", i18n.opt_view_2d)
					.addOption("25d", i18n.opt_view_25d)
					.setValue(this.plugin.settings.defaultViewMode)
					.onChange(async (val) => {
						this.plugin.settings.defaultViewMode = val === "25d" ? "25d" : "2d";
						await this.plugin.saveSettings();
					});
			});
	}

	private configureCachePrecisionSetting(setting: Setting, i18n: I18nStrings): void {
		setting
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
	}

	private configureCacheClearSetting(setting: Setting, i18n: I18nStrings): void {
		setting
			.setName(i18n.cache_name)
			.setDesc(
				this.plugin.cacheManager.isLoaded()
					? i18n.cache_desc(this.plugin.cacheManager.size())
					: i18n.cache_desc_unloaded
			)
			.addButton((btn) => {
				btn.setButtonText(i18n.clear_btn);
				markDestructiveButton(btn);
				btn.onClick(async () => {
					await this.plugin.cacheManager.clear();
					new Notice(i18n.clear_notice);
					this.refreshSettingsView();
				});
			});

		if (!this.plugin.cacheManager.isLoaded()) {
			void this.plugin.ensureCacheLoaded().then(() => {
				if (setting.settingEl.isConnected) {
					setting.setDesc(i18n.cache_desc(this.plugin.cacheManager.size()));
				}
			});
		}
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const i18n = t(this.plugin.settings.locale);

		const languageItem: SettingDefinitionItem = {
			name: i18n.lang_name,
			desc: i18n.lang_desc,
			render: (setting) => {
				this.configureLanguageSetting(setting, i18n);
			},
		};

		const engineGroup: SettingDefinitionGroup = {
			type: "group",
			heading: i18n.sec_engine,
			items: [
				{
					name: i18n.mode_name,
					desc: i18n.mode_desc,
					render: (setting) => {
						this.configureEmbeddingModeSetting(setting, i18n);
					},
				},
				{
					name: i18n.local_path_name,
					desc: i18n.local_path_desc,
					visible: () => this.plugin.settings.embeddingMode === "local-path",
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.local_path_name,
							i18n.local_path_desc,
							i18n.local_path_holder,
							() => this.plugin.settings.localModelPath,
							(val) => {
								this.plugin.settings.localModelPath = val;
							}
						);
					},
				},
				{
					name: i18n.api_url_name,
					desc: i18n.api_url_desc,
					visible: () => this.plugin.settings.embeddingMode !== "local-path",
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.api_url_name,
							i18n.api_url_desc,
							"https://api.openai.com/v1",
							() => this.plugin.settings.apiBaseUrl,
							(val) => {
								this.plugin.settings.apiBaseUrl = val;
							}
						);
					},
				},
				{
					name: i18n.api_key_name,
					desc: i18n.api_key_desc,
					visible: () => this.plugin.settings.embeddingMode !== "local-path",
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.api_key_name,
							i18n.api_key_desc,
							"sk-...",
							() => this.plugin.settings.apiKey,
							(val) => {
								this.plugin.settings.apiKey = val;
							}
						);
					},
				},
				{
					name: i18n.model_name,
					desc: i18n.model_desc,
					visible: () => this.plugin.settings.embeddingMode !== "local-path",
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.model_name,
							i18n.model_desc,
							"text-embedding-3-small",
							() => this.plugin.settings.embeddingModelName,
							(val) => {
								this.plugin.settings.embeddingModelName = val;
							}
						);
					},
				},
				{
					name: i18n.test_name,
					desc: i18n.test_desc,
					render: (setting) => {
						this.configureEmbeddingTestSetting(setting, i18n);
					},
				},
			],
		};

		const peakGroup: SettingDefinitionGroup = {
			type: "group",
			heading: i18n.sec_peak,
			items: [
				{
					name: i18n.llm_url_name,
					desc: i18n.llm_url_desc,
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.llm_url_name,
							i18n.llm_url_desc,
							"https://api.openai.com/v1",
							() => this.plugin.settings.llmBaseUrl,
							(val) => {
								this.plugin.settings.llmBaseUrl = val;
							}
						);
					},
				},
				{
					name: i18n.llm_key_name,
					desc: i18n.llm_key_desc,
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.llm_key_name,
							i18n.llm_key_desc,
							"sk-...",
							() => this.plugin.settings.llmApiKey,
							(val) => {
								this.plugin.settings.llmApiKey = val;
							}
						);
					},
				},
				{
					name: i18n.llm_model_name,
					desc: i18n.llm_model_desc,
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.llm_model_name,
							i18n.llm_model_desc,
							"gpt-4o-mini / deepseek-chat",
							() => this.plugin.settings.llmModelName,
							(val) => {
								this.plugin.settings.llmModelName = val;
							}
						);
					},
				},
				{
					name: i18n.test_name,
					desc: i18n.test_desc,
					render: (setting) => {
						this.configureLlmTestSetting(setting, i18n);
					},
				},
			],
		};

		const scanGroup: SettingDefinitionGroup = {
			type: "group",
			heading: i18n.sec_scan,
			items: [
				{
					name: i18n.ignore_name,
					desc: i18n.ignore_desc,
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.ignore_name,
							i18n.ignore_desc,
							i18n.ignore_holder,
							() => this.plugin.settings.excludedFolders,
							(val) => {
								this.plugin.settings.excludedFolders = val;
							},
							false
						);
					},
				},
				{
					name: i18n.ignore_quick_add_name,
					desc: i18n.ignore_quick_add_desc,
					visible: () => this.getVaultFolders().length > 0,
					render: (setting) => {
						this.configureQuickAddFolderSetting(setting, this.getVaultFolders(), i18n);
					},
				},
				{
					name: i18n.strategy_name,
					desc: i18n.strategy_desc,
					render: (setting) => {
						this.configureStrategySetting(setting, i18n);
					},
				},
				{
					name: i18n.sample_name,
					desc: i18n.sample_desc,
					render: (setting) => {
						this.configureSampleSetting(setting, i18n);
					},
				},
			],
		};

		const interactionGroup: SettingDefinitionGroup = {
			type: "group",
			heading: i18n.sec_interaction,
			items: [
				{
					name: i18n.radar_toggle_name,
					desc: i18n.radar_toggle_desc,
					render: (setting) => {
						this.configureToggleSetting(
							setting,
							i18n.radar_toggle_name,
							i18n.radar_toggle_desc,
							() => this.plugin.settings.autoLocateActiveNote,
							(val) => {
								this.plugin.settings.autoLocateActiveNote = val;
							}
						);
					},
				},
				{
					name: i18n.time_slider_toggle_name,
					desc: i18n.time_slider_toggle_desc,
					render: (setting) => {
						this.configureToggleSetting(
							setting,
							i18n.time_slider_toggle_name,
							i18n.time_slider_toggle_desc,
							() => this.plugin.settings.showTimeSlider,
							(val) => {
								this.plugin.settings.showTimeSlider = val;
							}
						);
					},
				},
				{
					name: i18n.time_field_name,
					desc: i18n.time_field_desc,
					render: (setting) => {
						this.configureTextSetting(
							setting,
							i18n.time_field_name,
							i18n.time_field_desc,
							"date",
							() => this.plugin.settings.timeFrontmatterKey,
							(val) => {
								this.plugin.settings.timeFrontmatterKey = val;
							}
						);
					},
				},
				{
					name: i18n.default_view_mode_name,
					desc: i18n.default_view_mode_desc,
					render: (setting) => {
						this.configureViewModeSetting(setting, i18n);
					},
				},
				{
					name: i18n.default_wikilinks_name,
					desc: i18n.default_wikilinks_desc,
					render: (setting) => {
						this.configureToggleSetting(
							setting,
							i18n.default_wikilinks_name,
							i18n.default_wikilinks_desc,
							() => this.plugin.settings.defaultShowWikilinks,
							(val) => {
								this.plugin.settings.defaultShowWikilinks = val;
							}
						);
					},
				},
				{
					name: i18n.default_search_collapsed_name,
					desc: i18n.default_search_collapsed_desc,
					render: (setting) => {
						this.configureToggleSetting(
							setting,
							i18n.default_search_collapsed_name,
							i18n.default_search_collapsed_desc,
							() => this.plugin.settings.defaultSearchCollapsed,
							(val) => {
								this.plugin.settings.defaultSearchCollapsed = val;
							}
						);
					},
				},
				{
					name: i18n.default_hud_hidden_name,
					desc: i18n.default_hud_hidden_desc,
					render: (setting) => {
						this.configureToggleSetting(
							setting,
							i18n.default_hud_hidden_name,
							i18n.default_hud_hidden_desc,
							() => this.plugin.settings.defaultHudHidden,
							(val) => {
								this.plugin.settings.defaultHudHidden = val;
							}
						);
					},
				},
			],
		};

		const dataGroup: SettingDefinitionGroup = {
			type: "group",
			heading: i18n.sec_data,
			items: [
				{
					name: i18n.cache_precision_name,
					desc: i18n.cache_precision_desc,
					render: (setting) => {
						this.configureCachePrecisionSetting(setting, i18n);
					},
				},
				{
					name: i18n.cache_name,
					desc: this.plugin.cacheManager.isLoaded()
						? i18n.cache_desc(this.plugin.cacheManager.size())
						: i18n.cache_desc_unloaded,
					render: (setting) => {
						this.configureCacheClearSetting(setting, i18n);
					},
				},
			],
		};

		return [languageItem, engineGroup, peakGroup, scanGroup, interactionGroup, dataGroup];
	}

	private renderLegacySettings(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.addClass("knowledge-map-settings");

		const i18n = t(this.plugin.settings.locale);

		new Setting(containerEl).setName(i18n.settings_title).setHeading();
		this.configureLanguageSetting(new Setting(containerEl), i18n);

		new Setting(containerEl).setName(i18n.sec_engine).setHeading();
		this.configureEmbeddingModeSetting(new Setting(containerEl), i18n);

		if (this.plugin.settings.embeddingMode === "local-path") {
			this.configureTextSetting(
				new Setting(containerEl),
				i18n.local_path_name,
				i18n.local_path_desc,
				i18n.local_path_holder,
				() => this.plugin.settings.localModelPath,
				(val) => {
					this.plugin.settings.localModelPath = val;
				}
			);
		} else {
			this.configureTextSetting(
				new Setting(containerEl),
				i18n.api_url_name,
				i18n.api_url_desc,
				"https://api.openai.com/v1",
				() => this.plugin.settings.apiBaseUrl,
				(val) => {
					this.plugin.settings.apiBaseUrl = val;
				}
			);
			this.configureTextSetting(
				new Setting(containerEl),
				i18n.api_key_name,
				i18n.api_key_desc,
				"sk-...",
				() => this.plugin.settings.apiKey,
				(val) => {
					this.plugin.settings.apiKey = val;
				}
			);
			this.configureTextSetting(
				new Setting(containerEl),
				i18n.model_name,
				i18n.model_desc,
				"text-embedding-3-small",
				() => this.plugin.settings.embeddingModelName,
				(val) => {
					this.plugin.settings.embeddingModelName = val;
				}
			);
		}

		this.configureEmbeddingTestSetting(new Setting(containerEl), i18n);

		new Setting(containerEl)
			.setName(i18n.sec_peak)
			.setDesc(i18n.sec_peak_desc)
			.setHeading();

		this.configureTextSetting(
			new Setting(containerEl),
			i18n.llm_url_name,
			i18n.llm_url_desc,
			"https://api.openai.com/v1",
			() => this.plugin.settings.llmBaseUrl,
			(val) => {
				this.plugin.settings.llmBaseUrl = val;
			}
		);
		this.configureTextSetting(
			new Setting(containerEl),
			i18n.llm_key_name,
			i18n.llm_key_desc,
			"sk-...",
			() => this.plugin.settings.llmApiKey,
			(val) => {
				this.plugin.settings.llmApiKey = val;
			}
		);
		this.configureTextSetting(
			new Setting(containerEl),
			i18n.llm_model_name,
			i18n.llm_model_desc,
			"gpt-4o-mini / deepseek-chat",
			() => this.plugin.settings.llmModelName,
			(val) => {
				this.plugin.settings.llmModelName = val;
			}
		);
		this.configureLlmTestSetting(new Setting(containerEl), i18n);

		new Setting(containerEl).setName(i18n.sec_scan).setHeading();
		this.configureTextSetting(
			new Setting(containerEl),
			i18n.ignore_name,
			i18n.ignore_desc,
			i18n.ignore_holder,
			() => this.plugin.settings.excludedFolders,
			(val) => {
				this.plugin.settings.excludedFolders = val;
			},
			false
		);

		const allFolders = this.getVaultFolders();
		if (allFolders.length > 0) {
			this.configureQuickAddFolderSetting(new Setting(containerEl), allFolders, i18n);
		}

		this.configureStrategySetting(new Setting(containerEl), i18n);
		this.configureSampleSetting(new Setting(containerEl), i18n);

		new Setting(containerEl).setName(i18n.sec_interaction).setHeading();
		this.configureToggleSetting(
			new Setting(containerEl),
			i18n.radar_toggle_name,
			i18n.radar_toggle_desc,
			() => this.plugin.settings.autoLocateActiveNote,
			(val) => {
				this.plugin.settings.autoLocateActiveNote = val;
			}
		);
		this.configureToggleSetting(
			new Setting(containerEl),
			i18n.time_slider_toggle_name,
			i18n.time_slider_toggle_desc,
			() => this.plugin.settings.showTimeSlider,
			(val) => {
				this.plugin.settings.showTimeSlider = val;
			}
		);
		this.configureTextSetting(
			new Setting(containerEl),
			i18n.time_field_name,
			i18n.time_field_desc,
			"date",
			() => this.plugin.settings.timeFrontmatterKey,
			(val) => {
				this.plugin.settings.timeFrontmatterKey = val;
			}
		);
		this.configureViewModeSetting(new Setting(containerEl), i18n);
		this.configureToggleSetting(
			new Setting(containerEl),
			i18n.default_wikilinks_name,
			i18n.default_wikilinks_desc,
			() => this.plugin.settings.defaultShowWikilinks,
			(val) => {
				this.plugin.settings.defaultShowWikilinks = val;
			}
		);
		this.configureToggleSetting(
			new Setting(containerEl),
			i18n.default_search_collapsed_name,
			i18n.default_search_collapsed_desc,
			() => this.plugin.settings.defaultSearchCollapsed,
			(val) => {
				this.plugin.settings.defaultSearchCollapsed = val;
			}
		);
		this.configureToggleSetting(
			new Setting(containerEl),
			i18n.default_hud_hidden_name,
			i18n.default_hud_hidden_desc,
			() => this.plugin.settings.defaultHudHidden,
			(val) => {
				this.plugin.settings.defaultHudHidden = val;
			}
		);

		new Setting(containerEl).setName(i18n.sec_data).setHeading();
		this.configureCachePrecisionSetting(new Setting(containerEl), i18n);
		this.configureCacheClearSetting(new Setting(containerEl), i18n);
	}
}
