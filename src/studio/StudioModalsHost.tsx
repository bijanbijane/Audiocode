import React from 'react';
import { RenderExportModal } from '../components/RenderExportModal';
import { NewProjectModal } from '../components/NewProjectModal';
import { SettingsCenterModal } from '../components/SettingsCenterModal';
import { ShortcutsCheatSheetModal } from '../components/ShortcutsCheatSheetModal';
import { LifecycleManagementModal } from '../components/LifecycleManagementModal';

export interface StudioModalsHostProps {
  appView: 'projects' | 'studio';
  locale: 'fa' | 'en';
  persianDigits: boolean;
  renderExportProps?: React.ComponentProps<typeof RenderExportModal>;
  newProjectProps: React.ComponentProps<typeof NewProjectModal>;
  settingsProps: React.ComponentProps<typeof SettingsCenterModal>;
  shortcutsProps: React.ComponentProps<typeof ShortcutsCheatSheetModal>;
  lifecycleProps: React.ComponentProps<typeof LifecycleManagementModal>;
}

export const StudioModalsHost: React.FC<StudioModalsHostProps> = ({
  appView,
  renderExportProps,
  newProjectProps,
  settingsProps,
  shortcutsProps,
  lifecycleProps,
}) => {
  return (
    <>
      {appView === 'studio' && renderExportProps && (
        <RenderExportModal {...renderExportProps} />
      )}

      <NewProjectModal {...newProjectProps} />
      <SettingsCenterModal {...settingsProps} />
      <ShortcutsCheatSheetModal {...shortcutsProps} />
      <LifecycleManagementModal {...lifecycleProps} />
    </>
  );
};
