import React from 'react';

import {ArrowRightFromSquare} from '@gravity-ui/icons';
import {Divider, Icon, Menu} from '@gravity-ui/uikit';
import block from 'bem-cn-lite';
import {I18n} from 'i18n';

import {DL} from '../../../../constants/common';
import {UserAvatar} from '../../../UserMenu/UserAvatar';

import './UserPanel.scss';

const b = block('dl-mobile-header-user-panel');

const i18n = I18n.keyset('component.aside-header.view');

export const UserPanel = () => {
    const user = DL.USER;
    return (
        <div className={b()}>
            <div className={b('user')}>
                <UserAvatar size="l" className={b('user-avatar')} />
                <div className={b('user-info')}>
                    <span className={b('user-name')} title={user.displayName}>
                        {user.displayName}
                    </span>
                    <span
                        className={b('user-description')}
                        title={DL.PROJECT_SESSION?.id || user.email}
                    >
                        {DL.PROJECT_SESSION?.id || user.email}
                    </span>
                </div>
            </div>
            <Divider orientation="horizontal" />
            <Menu>
                {DL.PROJECT_SESSION && (
                    <Menu.Item key="projects" href="/_bi/projects">
                        {DL.USER_LANG === 'ru' ? 'Проекты' : 'Projects'}
                    </Menu.Item>
                )}
                <Menu.Item
                    key="logout"
                    href={DL.PROJECT_SESSION ? '/_bi/logout' : '/auth/logout'}
                    className={b('menu-item')}
                >
                    <Icon data={ArrowRightFromSquare} size={20} className={b('menu-icon')} />
                    {i18n('label_logout')}
                </Menu.Item>
            </Menu>
        </div>
    );
};
