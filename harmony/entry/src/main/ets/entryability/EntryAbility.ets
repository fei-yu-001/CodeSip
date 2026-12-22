import { UIAbility, Want, AbilityConstant } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { fileInbox } from '../files/FileInbox';
import { windowTheme } from '../ui/UiBridge';
export default class EntryAbility extends UIAbility {
  onCreate(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    AppStorage.setOrCreate('codesipContext', this.context);
    void fileInbox.cleanup(this.context);
    void fileInbox.receive(want);
  }
  onForeground(): void { AppStorage.setOrCreate('codesipForeground', true); }
  onBackground(): void { AppStorage.setOrCreate('codesipForeground', false); }
  onNewWant(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    void fileInbox.receive(want);
  }
  onWindowStageCreate(windowStage: window.WindowStage): void {
    try {
      windowStage.getMainWindow().then((win) => {
        windowTheme.bind(win);
      }).catch(() => {});
    } catch (_) {}
    try {
      windowStage.loadContent('pages/Index', (error) => {
        if (error.code) { hilog.error(0x0000, 'CodeSip', 'Page load failed: %{public}d', error.code); }
      });
    } catch (_) {
      hilog.error(0x0000, 'CodeSip', 'Unable to load the reader page');
    }
  }
}
