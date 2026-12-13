'use client';

export type ProfileTabKey = 'projects' | 'skills';

interface ProfileTabsProps {
  activeTab: ProfileTabKey;
  onChangeTab: (tab: ProfileTabKey) => void;
}

export function ProfileTabs({ activeTab, onChangeTab }: ProfileTabsProps) {
  const isSkills = activeTab === 'skills';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onChangeTab(activeTab === 'projects' ? 'skills' : 'projects');
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChangeTab('projects');
    } else if (e.key === 'End') {
      e.preventDefault();
      onChangeTab('skills');
    }
  };

  return (
    <div
      role="tablist"
      aria-label="Profile sections"
      onKeyDown={handleKeyDown}
      className="relative grid grid-cols-2 p-1 rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)]"
    >
      {/* Sliding indicator using compositor transform only */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] transition-transform duration-200 ease-out motion-reduce:transition-none"
        style={{
          transform: isSkills ? 'translateX(100%)' : 'translateX(0%)',
        }}
      />

      <button
        type="button"
        role="tab"
        id="profile-tab-projects"
        aria-selected={activeTab === 'projects'}
        aria-controls="profile-panel-projects"
        tabIndex={activeTab === 'projects' ? 0 : -1}
        onClick={() => onChangeTab('projects')}
        className={`relative z-10 min-h-[44px] px-4 rounded-xl text-sm font-semibold whitespace-nowrap flex items-center justify-center transition-opacity duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
          activeTab === 'projects'
            ? 'text-[var(--jx-accent)] opacity-100'
            : 'text-[var(--jx-text-2)] opacity-85 hover:opacity-100'
        }`}
      >
        Projects
      </button>

      <button
        type="button"
        role="tab"
        id="profile-tab-skills"
        aria-selected={activeTab === 'skills'}
        aria-controls="profile-panel-skills"
        tabIndex={activeTab === 'skills' ? 0 : -1}
        onClick={() => onChangeTab('skills')}
        className={`relative z-10 min-h-[44px] px-4 rounded-xl text-sm font-semibold whitespace-nowrap flex items-center justify-center transition-opacity duration-200 ease-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
          activeTab === 'skills'
            ? 'text-[var(--jx-accent)] opacity-100'
            : 'text-[var(--jx-text-2)] opacity-85 hover:opacity-100'
        }`}
      >
        Skills
      </button>
    </div>
  );
}
