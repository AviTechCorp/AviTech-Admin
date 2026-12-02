import {
    EmailAuthProvider,
    onAuthStateChanged,
    reauthenticateWithCredential,
    reload,
    sendEmailVerification,
    signOut,
    updatePassword
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
    collection,
    deleteField,
    deleteDoc,
    doc,
    getDoc,
    getDocs,
    onSnapshot,
    orderBy,
    query,
    serverTimestamp,
    setDoc,
    updateDoc,
    writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js';
import { ADMIN_EMAIL, auth, db, firebaseApp } from './firebase-config.js';
import { DEFAULT_SITE_CONTENT } from './site-content.js';

const gate = document.getElementById('adminGate');
const gateMessage = document.getElementById('gateMessage');
const gateAccountLink = document.getElementById('gateAccountLink');
const dashboard = document.getElementById('adminDashboard');
const verifyAgainButton = document.getElementById('verifyAgainButton');
const signOutButton = document.getElementById('signOutButton');
const gateSignOutButton = document.getElementById('gateSignOutButton');
const status = document.getElementById('adminStatus');
const editor = document.getElementById('contentEditor');
const productForm = document.getElementById('productEditor');
const homepageSectionNav = document.getElementById('homepageSectionNav');
const publishState = document.getElementById('publishState');
const saveContentButton = document.getElementById('saveContentButton');
const themeButtons = [
    { button: document.getElementById('adminThemeToggle'), icon: document.getElementById('adminThemeIcon') },
    { button: document.getElementById('settingsThemeButton'), icon: document.getElementById('settingsThemeIcon'), label: document.getElementById('settingsThemeLabel') }
];
let content = structuredClone(DEFAULT_SITE_CONTENT);
let contentDirty = false;
let currentTheme = localStorage.getItem('avitech-theme') || 'dark';
let unsubscribeInquiries;
let unsubscribeReviews;
let unsubscribeReviewContacts;
let unsubscribeMembers;
let selectedInquiry;
let selectedReview;
let latestReviews = [];
let reviewContactsById = new Map();
let hasLoadedReviewContacts = false;
const sendReviewReplyEmail = httpsCallable(getFunctions(firebaseApp, 'us-central1'), 'sendReviewReplyEmail');

function applyTheme(theme) {
    currentTheme = theme === 'light' ? 'light' : 'dark';
    document.body.setAttribute('data-theme', currentTheme);
    localStorage.setItem('avitech-theme', currentTheme);
    const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
    const label = `Switch to ${nextTheme} mode`;
    themeButtons.forEach(({ button, icon, label: textLabel }) => {
        if (!button || !icon) return;
        icon.textContent = currentTheme === 'dark' ? '☀️' : '🌙';
        button.setAttribute('aria-label', label);
        button.title = label;
        if (textLabel) textLabel.textContent = label;
    });
}

applyTheme(currentTheme);
themeButtons.forEach(({ button }) => {
    button?.addEventListener('click', () => applyTheme(currentTheme === 'dark' ? 'light' : 'dark'));
});

const sectionLabels = {
    pageTitle: 'Page settings',
    navigation: 'Navigation',
    hero: 'Hero',
    stats: 'Statistics',
    services: 'Services',
    products: 'Products section',
    technologies: 'Tech stack',
    process: 'Process',
    contact: 'Contact',
    footer: 'Footer'
};

function emailActionSettings(returnPath) {
    if (['localhost', '127.0.0.1'].includes(window.location.hostname)) return undefined;
    return { url: new URL(returnPath, window.location.href).href };
}

function formatLabel(value) {
    return String(value)
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .replace(/^./, character => character.toUpperCase());
}

function productAccessLabel(accessLevel) {
    if (accessLevel === 'public') return 'Public · no registration';
    if (accessLevel === 'paid') return 'Paid subscription';
    return 'Free member access';
}

function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('error', isError);
}

function markContentDirty() {
    contentDirty = true;
    publishState.textContent = 'Unsaved changes';
    publishState.classList.add('is-dirty');
}

function renderHomepageSectionNav() {
    homepageSectionNav.replaceChildren();
    Object.keys(content).forEach(key => {
        const link = document.createElement('a');
        link.href = `#homepage-${key}`;
        link.textContent = sectionLabels[key] || key;
        link.addEventListener('click', () => {
            const section = document.getElementById(`homepage-section-${key}`);
            if (section) section.open = true;
        });
        homepageSectionNav.append(link);
    });
}

function navigateToView() {
    const rawHash = window.location.hash.slice(1);
    const homepageSection = rawHash.startsWith('homepage-') ? rawHash.slice('homepage-'.length) : null;
    const requestedView = homepageSection ? 'homepage' : rawHash;
    const validViews = ['overview', 'homepage', 'products', 'members', 'inquiries', 'reviews', 'settings'];
    const view = validViews.includes(requestedView) ? requestedView : 'overview';
    document.querySelectorAll('[data-view-panel]').forEach(panel => {
        panel.hidden = panel.dataset.viewPanel !== view;
    });
    document.querySelectorAll('.admin-nav-link').forEach(link => {
        const isCurrent = link.dataset.view === view;
        link.classList.toggle('active', isCurrent);
        if (isCurrent) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    });
    document.getElementById('currentPageLabel').textContent = {
        overview: 'Overview',
        homepage: homepageSection ? sectionLabels[homepageSection] || 'Homepage content' : 'Homepage content',
        products: 'Live products',
        members: 'Members',
        inquiries: 'Enquiries',
        reviews: 'Reviews & ratings',
        settings: 'Settings'
    }[view];
    saveContentButton.hidden = view !== 'homepage';
    publishState.hidden = view !== 'homepage';

    if (homepageSection) {
        requestAnimationFrame(() => {
            const section = document.getElementById(`homepage-section-${homepageSection}`);
            if (section) {
                section.open = true;
                section.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    }
}

window.addEventListener('hashchange', navigateToView);
window.addEventListener('beforeunload', event => {
    if (!contentDirty) return;
    event.preventDefault();
    event.returnValue = '';
});

function setAtPath(target, path, value) {
    const parent = path.slice(0, -1).reduce((current, key) => current[key], target);
    parent[path[path.length - 1]] = value;
}

function makeEditorNode(label, path, value) {
    if (Array.isArray(value)) {
        const group = document.createElement('fieldset');
        group.className = 'editor-array';
        const legend = document.createElement('legend');
        legend.textContent = formatLabel(label);
        group.append(legend);
        const list = document.createElement('div');
        list.className = 'editor-array-items';
        value.forEach((item, index) => {
            const card = document.createElement('div');
            card.className = 'editor-item';
            const heading = document.createElement('div');
            heading.className = 'editor-item-heading';
            const title = document.createElement('strong');
            title.textContent = `${label} ${index + 1}`;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'editor-remove';
            remove.textContent = 'Remove';
            remove.addEventListener('click', () => {
                value.splice(index, 1);
                markContentDirty();
                renderContentEditor();
            });
            heading.append(title, remove);
            card.append(heading);
            if (item && typeof item === 'object') {
                Object.entries(item).forEach(([key, child]) => card.append(makeEditorNode(key, [...path, index, key], child)));
            } else {
                card.append(makeEditorNode('Value', [...path, index], item));
            }
            list.append(card);
        });
        group.append(list);
        const addButton = document.createElement('button');
        addButton.type = 'button';
        addButton.className = 'portal-secondary editor-add';
        addButton.textContent = `Add ${label.replace(/s$/, '')}`;
        addButton.addEventListener('click', () => {
            const template = value[0];
            if (template === undefined) {
                setStatus(`Cannot add an item to empty "${label}" because it has no field template.`, true);
                return;
            }
            value.push(Array.isArray(template) ? [] : typeof template === 'object' ? structuredClone(template) : '');
            markContentDirty();
            renderContentEditor();
        });
        group.append(addButton);
        return group;
    }

    if (value && typeof value === 'object') {
        const group = document.createElement('fieldset');
        group.className = 'editor-object';
        const legend = document.createElement('legend');
        legend.textContent = formatLabel(label);
        group.append(legend);
        Object.entries(value).forEach(([key, child]) => group.append(makeEditorNode(key, [...path, key], child)));
        return group;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'form-group editor-field';
    const fieldId = `field-${path.map(part => String(part).replace(/[^a-z0-9_-]/gi, '-')).join('-')}`;
    const fieldLabel = document.createElement('label');
    fieldLabel.htmlFor = fieldId;
    fieldLabel.textContent = formatLabel(label);
    const input = document.createElement('textarea');
    input.id = fieldId;
    input.rows = String(value || '').length > 100 ? 3 : 2;
    input.value = value ?? '';
    input.dataset.editorPath = JSON.stringify(path);
    input.addEventListener('input', () => {
        setAtPath(content, path, input.value);
        markContentDirty();
    });
    wrapper.append(fieldLabel, input);
    return wrapper;
}

function renderContentEditor() {
    editor.replaceChildren();
    Object.entries(content).forEach(([key, value]) => {
        const section = document.createElement('details');
        section.className = 'homepage-editor-section';
        section.id = `homepage-section-${key}`;
        section.open = false;
        const summary = document.createElement('summary');
        const icon = document.createElement('span');
        icon.className = 'editor-section-icon';
        icon.textContent = '✦';
        const copy = document.createElement('span');
        copy.className = 'editor-section-copy';
        const title = document.createElement('strong');
        title.textContent = sectionLabels[key] || key;
        const description = document.createElement('small');
        description.textContent = key === 'pageTitle' ? 'Browser tab title' : `Edit ${sectionLabels[key] || key} content`;
        copy.append(title, description);
        const chevron = document.createElement('span');
        chevron.className = 'editor-section-chevron';
        chevron.textContent = '⌄';
        summary.append(icon, copy, chevron);
        section.append(summary, makeEditorNode(key, [key], value));
        editor.append(section);
    });
    renderHomepageSectionNav();
    document.getElementById('overviewSectionCount').textContent = String(Object.keys(content).length);
    navigateToView();
}

function validateContent(value, path = 'content') {
    if (typeof value === 'string') {
        if (value.length > 2000) throw new Error(`${path} is too long (maximum 2,000 characters).`);
        return;
    }
    if (Array.isArray(value)) {
        if (value.length > 50) throw new Error(`${path} has too many items (maximum 50).`);
        value.forEach((item, index) => validateContent(item, `${path}[${index}]`));
        return;
    }
    if (value && typeof value === 'object') {
        Object.entries(value).forEach(([key, child]) => validateContent(child, `${path}.${key}`));
        return;
    }
    throw new Error(`${path} contains an unsupported value.`);
}

async function saveHomepage() {
    try {
        validateContent(content);
        await setDoc(doc(db, 'site', 'home'), { content, updatedAt: serverTimestamp() });
        contentDirty = false;
        publishState.textContent = 'All changes saved';
        publishState.classList.remove('is-dirty');
        setStatus('Homepage changes published successfully.');
    } catch (error) {
        console.error('Could not publish homepage content:', error);
        setStatus(error.message || 'Homepage changes could not be published.', true);
    }
}

saveContentButton.addEventListener('click', saveHomepage);
const adminSidebar = document.querySelector('.admin-sidebar');
const adminMenuToggle = document.getElementById('adminMenuToggle');

function setMobileMenuOpen(isOpen) {
    document.body.classList.toggle('admin-menu-open', isOpen);
    adminMenuToggle.setAttribute('aria-expanded', String(isOpen));
    adminSidebar.inert = window.innerWidth <= 760 && !isOpen;
}

if (window.innerWidth <= 760) adminSidebar.inert = true;
document.querySelectorAll('.admin-nav-link').forEach(link => {
    link.addEventListener('click', () => {
        if (window.innerWidth <= 760) setMobileMenuOpen(false);
    });
});
adminMenuToggle.addEventListener('click', () => {
    setMobileMenuOpen(!document.body.classList.contains('admin-menu-open'));
});
document.addEventListener('click', event => {
    if (window.innerWidth > 760 || !document.body.classList.contains('admin-menu-open')) return;
    if (event.target.closest('.admin-sidebar a')) {
        setMobileMenuOpen(false);
        return;
    }
    if (!adminSidebar.contains(event.target) && !adminMenuToggle.contains(event.target)) setMobileMenuOpen(false);
});
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('admin-menu-open')) {
        setMobileMenuOpen(false);
        adminMenuToggle.focus();
    }
});
window.addEventListener('resize', () => {
    if (window.innerWidth > 760) {
        document.body.classList.remove('admin-menu-open');
        adminMenuToggle.setAttribute('aria-expanded', 'false');
        adminSidebar.inert = false;
    } else if (!document.body.classList.contains('admin-menu-open')) {
        adminSidebar.inert = true;
    }
});

function resetProductForm() {
    productForm.reset();
    document.getElementById('productId').value = '';
    document.getElementById('productIcon').value = '🚀';
    document.getElementById('productRating').value = '0';
    document.getElementById('productAccessLevel').value = 'free';
    document.getElementById('saveProductButton').textContent = 'Publish product';
    document.getElementById('productFormHeading').textContent = 'Add a product';
    document.getElementById('cancelProductEdit').hidden = true;
}

function editProduct(product) {
    document.getElementById('productId').value = product.id;
    document.getElementById('productName').value = product.name || '';
    document.getElementById('productType').value = product.type || 'web-app';
    document.getElementById('productLink').value = product.link || '';
    document.getElementById('productAccessLevel').value = product.accessLevel || 'free';
    document.getElementById('productIcon').value = product.icon || '🚀';
    document.getElementById('productDescription').value = product.description || '';
    document.getElementById('productTags').value = Array.isArray(product.tags) ? product.tags.join(', ') : '';
    document.getElementById('productRating').value = String(product.rating || 0);
    document.getElementById('saveProductButton').textContent = 'Save product';
    document.getElementById('productFormHeading').textContent = 'Edit product';
    document.getElementById('cancelProductEdit').hidden = false;
    productForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function loadAdminProducts() {
    const list = document.getElementById('productAdminList');
    try {
        await migrateLegacyProducts();
        const [snapshot, linkSnapshot] = await Promise.all([
            getDocs(collection(db, 'products')),
            getDocs(collection(db, 'productLinks'))
        ]);
        const linksById = new Map(linkSnapshot.docs.map(link => [link.id, link.data().url]));
        list.replaceChildren();
        document.getElementById('productCount').textContent = String(snapshot.size);
        document.getElementById('overviewProductCount').textContent = String(snapshot.size);
        document.getElementById('productListCount').textContent = `${snapshot.size} ${snapshot.size === 1 ? 'product' : 'products'}`;
        if (snapshot.empty) {
            const empty = document.createElement('p');
            empty.className = 'panel-intro';
            empty.textContent = 'No products published yet.';
            list.append(empty);
            return;
        }
        snapshot.forEach(snapshotProduct => {
            const product = {
                id: snapshotProduct.id,
                ...snapshotProduct.data(),
                link: linksById.get(snapshotProduct.id) || ''
            };
            const row = document.createElement('article');
            row.className = 'product-admin-row';
            const summary = document.createElement('div');
            const name = document.createElement('strong');
            name.textContent = product.name;
            const access = document.createElement('span');
            access.className = 'product-access-label';
            access.textContent = productAccessLabel(product.accessLevel);
            const link = document.createElement('a');
            if (product.link) {
                link.href = product.link;
                link.textContent = product.link;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                summary.append(name, access, link);
            } else {
                summary.append(name, access);
            }
            const actions = document.createElement('div');
            actions.className = 'admin-actions';
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'portal-secondary';
            edit.textContent = 'Edit';
            edit.addEventListener('click', () => editProduct(product));
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'editor-remove';
            remove.textContent = 'Delete';
            remove.addEventListener('click', async () => {
                if (!window.confirm(`Delete "${product.name}" from the live products section?`)) return;
                try {
                    const batch = writeBatch(db);
                    batch.delete(doc(db, 'products', product.id));
                    batch.delete(doc(db, 'productLinks', product.id));
                    await batch.commit();
                    await loadAdminProducts();
                    setStatus('Product deleted.');
                } catch (error) {
                    console.error('Could not delete product:', error);
                    setStatus(error.message || 'Product could not be deleted.', true);
                }
            });
            actions.append(edit, remove);
            row.append(summary, actions);
            list.append(row);
        });
    } catch (error) {
        console.error('Could not load products for administration:', error);
        setStatus(error.message || 'Products could not be loaded.', true);
    }
}

async function migrateLegacyProducts() {
    const snapshot = await getDocs(collection(db, 'products'));
    const needsMigration = snapshot.docs.filter(product => {
        const data = product.data();
        return Object.prototype.hasOwnProperty.call(data, 'link')
            || !['public', 'free', 'paid'].includes(data.accessLevel);
    });

    for (let offset = 0; offset < needsMigration.length; offset += 200) {
        const batch = writeBatch(db);
        needsMigration.slice(offset, offset + 200).forEach(product => {
            const data = product.data();
            const updates = {
                accessLevel: ['public', 'free', 'paid'].includes(data.accessLevel) ? data.accessLevel : 'free'
            };
            if (Object.prototype.hasOwnProperty.call(data, 'link')) {
                if (typeof data.link !== 'string' || !/^https?:\/\//i.test(data.link)) {
                    throw new Error(`The product "${data.name || product.id}" has an invalid live URL and could not be migrated.`);
                }
                batch.set(doc(db, 'productLinks', product.id), { url: data.link });
                updates.link = deleteField();
            }
            batch.update(doc(db, 'products', product.id), updates);
        });
        await batch.commit();
    }
}

function subscribeToAdminMembers() {
    unsubscribeMembers?.();
    const list = document.getElementById('memberAdminList');
    unsubscribeMembers = onSnapshot(collection(db, 'userAccess'), snapshot => {
        const members = snapshot.docs
            .map(member => ({ id: member.id, ...member.data() }))
            .sort((first, second) => String(first.email).localeCompare(String(second.email)));
        list.replaceChildren();
        document.getElementById('memberCount').textContent = String(members.length);
        document.getElementById('memberListCount').textContent = `${members.length} ${members.length === 1 ? 'member' : 'members'}`;
        if (members.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'panel-intro';
            empty.textContent = 'No verified members have opened the member area yet.';
            list.append(empty);
            return;
        }

        members.forEach(member => {
            const row = document.createElement('article');
            row.className = 'member-admin-row';
            const details = document.createElement('div');
            details.className = 'member-admin-details';
            const email = document.createElement('strong');
            email.textContent = member.email;
            const status = document.createElement('span');
            status.className = member.subscriptionActive ? 'member-access-active' : 'member-access-inactive';
            status.textContent = member.subscriptionActive ? 'Subscription active' : 'Free account';
            details.append(email, status);

            const button = document.createElement('button');
            button.type = 'button';
            button.className = member.subscriptionActive ? 'editor-remove' : 'portal-secondary';
            button.textContent = member.subscriptionActive ? 'Revoke subscription' : 'Grant subscription';
            button.addEventListener('click', async () => {
                button.disabled = true;
                try {
                    await updateDoc(doc(db, 'userAccess', member.id), {
                        subscriptionActive: !member.subscriptionActive
                    });
                    setStatus(member.subscriptionActive ? 'Subscription access revoked.' : 'Subscription access granted.');
                } catch (error) {
                    console.error('Could not update member subscription access:', error);
                    setStatus(error.message || 'Member access could not be updated.', true);
                    button.disabled = false;
                }
            });
            row.append(details, button);
            list.append(row);
        });
    }, error => {
        console.error('Could not load members for administration:', error);
        setStatus(error.message || 'Member accounts could not be loaded.', true);
    });
}

function subscribeToAdminInquiries() {
    if (unsubscribeInquiries) unsubscribeInquiries();
    const list = document.getElementById('inquiryAdminList');
    const inquiryQuery = query(collection(db, 'inquiries'), orderBy('createdAt', 'desc'));
    unsubscribeInquiries = onSnapshot(inquiryQuery, snapshot => {
        list.replaceChildren();
        const unreadCount = snapshot.docs.filter(inquiry => inquiry.data().status === 'new').length;
        document.getElementById('inquiryCount').textContent = String(unreadCount);
        document.getElementById('inquiryListCount').textContent = `${snapshot.size} ${snapshot.size === 1 ? 'enquiry' : 'enquiries'}`;
        if (snapshot.empty) {
            const empty = document.createElement('p');
            empty.className = 'panel-intro inquiry-empty';
            empty.textContent = 'No enquiries yet. Messages submitted through the website will appear here.';
            list.append(empty);
            return;
        }

        snapshot.forEach(inquirySnapshot => {
            const inquiry = inquirySnapshot.data();
            const nameButton = document.createElement('button');
            nameButton.type = 'button';
            nameButton.className = `inquiry-name${inquiry.status === 'new' ? ' is-unread' : ''}`;
            nameButton.textContent = inquiry.name;
            nameButton.setAttribute('aria-label', `${inquiry.status === 'new' ? 'New enquiry' : 'Read enquiry'} from ${inquiry.name}. Open message details.`);
            nameButton.addEventListener('click', () => openInquiryDetails(inquirySnapshot.id, inquiry));
            list.append(nameButton);
        });
    }, error => {
        console.error('Could not load client enquiries:', error);
        setStatus(error.message || 'Enquiries could not be loaded.', true);
    });
}

function openInquiryDetails(inquiryId, inquiry) {
    selectedInquiry = { id: inquiryId, ...inquiry };
    const date = selectedInquiry.createdAt?.toDate?.();
    document.getElementById('inquiryDialogName').textContent = selectedInquiry.name;
    document.getElementById('inquiryDialogDate').textContent = date
        ? new Intl.DateTimeFormat('en-ZA', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
        : 'Just received';
    document.getElementById('inquiryDialogSubject').textContent = selectedInquiry.subject;
    document.getElementById('inquiryDialogMessage').textContent = selectedInquiry.message;
    document.getElementById('inquiryDialogStatus').textContent = '';
    document.getElementById('toggleInquiryStatusButton').textContent = selectedInquiry.status === 'new' ? 'Mark as read' : 'Mark as new';

    const contacts = document.getElementById('inquiryDialogContacts');
    contacts.replaceChildren();
    const email = document.createElement('a');
    email.href = `mailto:${selectedInquiry.email}`;
    email.textContent = selectedInquiry.email;
    email.setAttribute('aria-label', `Reply to ${selectedInquiry.name} by email`);
    contacts.append(email);
    if (selectedInquiry.phone) {
        const phone = document.createElement('a');
        phone.href = `tel:${selectedInquiry.phone.replace(/[^\d+]/g, '')}`;
        phone.textContent = selectedInquiry.phone;
        phone.setAttribute('aria-label', `Call ${selectedInquiry.name}`);
        contacts.append(phone);
    }

    const dialog = document.getElementById('inquiryDialog');
    if (!dialog.open) dialog.showModal();
}

document.getElementById('closeInquiryDialog').addEventListener('click', () => {
    document.getElementById('inquiryDialog').close();
});
document.getElementById('inquiryDialog').addEventListener('click', event => {
    if (event.target === event.currentTarget) event.currentTarget.close();
});
document.getElementById('toggleInquiryStatusButton').addEventListener('click', async event => {
    if (!selectedInquiry) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
        const status = selectedInquiry.status === 'new' ? 'read' : 'new';
        await updateDoc(doc(db, 'inquiries', selectedInquiry.id), { status });
        selectedInquiry.status = status;
        button.textContent = status === 'new' ? 'Mark as read' : 'Mark as new';
    } catch (error) {
        console.error('Could not update enquiry status:', error);
        document.getElementById('inquiryDialogStatus').textContent = error.message || 'Enquiry status could not be updated.';
    } finally {
        button.disabled = false;
    }
});
document.getElementById('deleteInquiryButton').addEventListener('click', async event => {
    if (!selectedInquiry || !window.confirm(`Delete the enquiry from ${selectedInquiry.name}? This cannot be undone.`)) return;
    const button = event.currentTarget;
    button.disabled = true;
    try {
        await deleteDoc(doc(db, 'inquiries', selectedInquiry.id));
        document.getElementById('inquiryDialog').close();
        setStatus('Enquiry deleted.');
    } catch (error) {
        console.error('Could not delete enquiry:', error);
        document.getElementById('inquiryDialogStatus').textContent = error.message || 'Enquiry could not be deleted.';
    } finally {
        button.disabled = false;
    }
});

function renderAdminReviews() {
    const list = document.getElementById('reviewAdminList');
    list.replaceChildren();
    document.getElementById('reviewCount').textContent = String(latestReviews.length);
    document.getElementById('reviewListCount').textContent = `${latestReviews.length} ${latestReviews.length === 1 ? 'review' : 'reviews'}`;
    if (!hasLoadedReviewContacts) return;
    if (!latestReviews.length) {
        const empty = document.createElement('p');
        empty.className = 'panel-intro inquiry-empty';
        empty.textContent = 'No product reviews yet. Reviews from the website will appear here.';
        list.append(empty);
        return;
    }

    latestReviews.forEach(review => {
        const nameButton = document.createElement('button');
        nameButton.type = 'button';
        nameButton.className = 'inquiry-name review-name';
        nameButton.textContent = review.name;
        nameButton.setAttribute('aria-label', `Open ${review.rating} star review from ${review.name}`);
        const stars = document.createElement('span');
        stars.className = 'review-name-stars';
        stars.textContent = `${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)}`;
        stars.setAttribute('aria-hidden', 'true');
        nameButton.append(stars);
        nameButton.addEventListener('click', () => openAdminReviewDetails(review));
        list.append(nameButton);
    });
}

function openAdminReviewDetails(review) {
    selectedReview = { ...review };
    const contact = reviewContactsById.get(review.id);
    const createdAt = review.createdAt?.toDate?.();
    document.getElementById('adminReviewName').textContent = review.name;
    document.getElementById('adminReviewDate').textContent = createdAt
        ? new Intl.DateTimeFormat('en-ZA', { dateStyle: 'medium', timeStyle: 'short' }).format(createdAt)
        : 'Just received';
    document.getElementById('adminReviewProduct').textContent = `Product: ${review.productName}`;
    document.getElementById('adminReviewStars').textContent = `${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)}`;
    document.getElementById('adminReviewStars').setAttribute('aria-label', `${review.rating} out of 5 stars`);
    document.getElementById('adminReviewComment').textContent = review.comment;
    document.getElementById('adminReviewReply').value = review.reply || '';
    document.getElementById('adminReviewReplyStatus').textContent = '';

    const contacts = document.getElementById('adminReviewContacts');
    contacts.replaceChildren();
    if (contact?.email) {
        const email = document.createElement('a');
        email.href = `mailto:${contact.email}`;
        email.textContent = contact.email;
        email.setAttribute('aria-label', `Email reviewer ${review.name}`);
        contacts.append(email);
    } else {
        const unavailable = document.createElement('span');
        unavailable.textContent = 'Reviewer email is unavailable.';
        contacts.append(unavailable);
    }

    document.getElementById('adminReviewDialog').showModal();
}

document.getElementById('closeAdminReview').addEventListener('click', () => {
    document.getElementById('adminReviewDialog').close();
});
document.getElementById('adminReviewDialog').addEventListener('click', event => {
    if (event.target === event.currentTarget) event.currentTarget.close();
});
document.getElementById('adminReviewReplyForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!selectedReview) return;
    const reply = document.getElementById('adminReviewReply').value.trim();
    const button = document.getElementById('sendReviewReplyButton');
    const replyStatus = document.getElementById('adminReviewReplyStatus');
    replyStatus.textContent = '';
    if (!reply || reply.length > 2000) {
        replyStatus.textContent = 'Write a reply of no more than 2,000 characters.';
        return;
    }
    if (!reviewContactsById.get(selectedReview.id)?.email) {
        replyStatus.textContent = 'The reviewer’s email is unavailable, so the reply cannot be emailed.';
        return;
    }

    button.disabled = true;
    button.textContent = 'Sending reply…';
    try {
        await updateDoc(doc(db, 'productReviews', selectedReview.id), { reply });
        selectedReview.reply = reply;
        await sendReviewReplyEmail({ reviewId: selectedReview.id, reply });
        replyStatus.textContent = 'Your reply is public and an email notification has been sent to the reviewer.';
    } catch (error) {
        console.error('Could not save or email product review reply:', error);
        replyStatus.textContent = error.code === 'functions/internal'
            ? 'The reply was saved, but the email function could not be reached. Deploy sendReviewReplyEmail to avitech-ba800 in us-central1, then try sending again.'
            : error.message || 'The reply could not be sent. Check the email setup and try again.';
    } finally {
        button.disabled = false;
        button.textContent = 'Send reply & notify reviewer';
    }
});

function subscribeToAdminReviews() {
    unsubscribeReviews?.();
    unsubscribeReviewContacts?.();
    hasLoadedReviewContacts = false;
    latestReviews = [];
    reviewContactsById = new Map();
    const reviewsQuery = query(collection(db, 'productReviews'), orderBy('createdAt', 'desc'));
    unsubscribeReviews = onSnapshot(reviewsQuery, snapshot => {
        latestReviews = snapshot.docs.map(review => ({ id: review.id, ...review.data() }));
        renderAdminReviews();
    }, error => {
        console.error('Could not load product reviews for administration:', error);
        setStatus(error.message || 'Product reviews could not be loaded.', true);
    });
    unsubscribeReviewContacts = onSnapshot(collection(db, 'reviewContacts'), snapshot => {
        reviewContactsById = new Map(snapshot.docs.map(contact => [contact.id, contact.data()]));
        hasLoadedReviewContacts = true;
        renderAdminReviews();
    }, error => {
        console.error('Could not load private reviewer contacts:', error);
        setStatus(error.message || 'Reviewer contact details could not be loaded.', true);
    });
}

function stopAdminSubscriptions() {
    unsubscribeInquiries?.();
    unsubscribeReviews?.();
    unsubscribeReviewContacts?.();
    unsubscribeMembers?.();
    unsubscribeInquiries = undefined;
    unsubscribeReviews = undefined;
    unsubscribeReviewContacts = undefined;
    unsubscribeMembers = undefined;
}

productForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = document.getElementById('saveProductButton');
    button.disabled = true;
    const link = document.getElementById('productLink').value.trim();
    if (!/^https?:\/\//i.test(link)) {
        setStatus('Product links must start with http:// or https://.', true);
        button.disabled = false;
        return;
    }
    const product = {
        name: document.getElementById('productName').value.trim(),
        type: document.getElementById('productType').value,
        description: document.getElementById('productDescription').value.trim(),
        tags: document.getElementById('productTags').value.split(',').map(tag => tag.trim()).filter(Boolean),
        rating: Number(document.getElementById('productRating').value),
        icon: document.getElementById('productIcon').value.trim() || '🚀',
        accessLevel: document.getElementById('productAccessLevel').value,
        updatedAt: serverTimestamp()
    };
    try {
        const existingId = document.getElementById('productId').value;
        const productRef = existingId ? doc(db, 'products', existingId) : doc(collection(db, 'products'));
        const linkRef = doc(db, 'productLinks', productRef.id);
        const batch = writeBatch(db);
        if (existingId) batch.update(productRef, product);
        else batch.set(productRef, product);
        batch.set(linkRef, { url: link });
        await batch.commit();
        resetProductForm();
        await loadAdminProducts();
        setStatus(existingId ? 'Product updated.' : 'Product published.');
    } catch (error) {
        console.error('Could not save product:', error);
        setStatus(error.message || 'Product could not be saved.', true);
    } finally {
        button.disabled = false;
    }
});

document.getElementById('cancelProductEdit').addEventListener('click', resetProductForm);
const changePasswordForm = document.getElementById('changePasswordForm');
const passwordStatus = document.getElementById('passwordStatus');
const changePasswordButton = document.getElementById('changePasswordButton');

changePasswordForm.addEventListener('submit', async event => {
    event.preventDefault();
    passwordStatus.textContent = '';
    passwordStatus.classList.remove('error');
    const currentPassword = document.getElementById('currentPassword').value;
    const newPassword = document.getElementById('newPassword').value;
    const confirmNewPassword = document.getElementById('confirmNewPassword').value;

    if (newPassword !== confirmNewPassword) {
        passwordStatus.textContent = 'The new passwords do not match.';
        passwordStatus.classList.add('error');
        document.getElementById('confirmNewPassword').focus();
        return;
    }
    if (newPassword.length < 6) {
        passwordStatus.textContent = 'Choose a password with at least 6 characters.';
        passwordStatus.classList.add('error');
        return;
    }
    const user = auth.currentUser;
    if (!user?.email) {
        passwordStatus.textContent = 'Your admin session has expired. Sign in again to change your password.';
        passwordStatus.classList.add('error');
        return;
    }

    changePasswordButton.disabled = true;
    try {
        const credential = EmailAuthProvider.credential(user.email, currentPassword);
        await reauthenticateWithCredential(user, credential);
        await updatePassword(user, newPassword);
        changePasswordForm.reset();
        passwordStatus.textContent = 'Password updated successfully.';
    } catch (error) {
        console.error('Could not update admin password:', error);
        passwordStatus.textContent = error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential'
            ? 'The current password is incorrect. Check it and try again.'
            : error.code === 'auth/weak-password'
                ? 'Choose a stronger password with at least 6 characters.'
                : error.code === 'auth/requires-recent-login'
                    ? 'For security, sign out and sign in again before changing your password.'
                    : error.message || 'The password could not be updated.';
        passwordStatus.classList.add('error');
    } finally {
        changePasswordButton.disabled = false;
    }
});

signOutButton.addEventListener('click', () => signOut(auth).catch(error => {
    console.error('Could not sign out:', error);
    setStatus(error.message || 'Could not sign out.', true);
}));
gateSignOutButton.addEventListener('click', () => signOut(auth).catch(error => {
    console.error('Could not sign out:', error);
    gateMessage.textContent = error.message || 'Could not sign out.';
}));

const resendVerificationButton = document.getElementById('resendVerificationButton');
resendVerificationButton.addEventListener('click', async () => {
    if (!auth.currentUser) return;
    try {
        await sendEmailVerification(auth.currentUser, emailActionSettings('admin.html'));
        gateMessage.textContent = `A new verification email has been sent to ${ADMIN_EMAIL}. Open its link, then return to the admin page and choose “I've verified my email — check again.”`;
    } catch (error) {
        console.error('Could not resend admin verification email:', error);
        gateMessage.textContent = error.message || 'The verification email could not be sent.';
    }
});

verifyAgainButton.addEventListener('click', async () => {
    if (!auth.currentUser) return;
    try {
        await reload(auth.currentUser);
        await auth.currentUser.getIdToken(true);
        if (auth.currentUser.emailVerified) {
            await activateDashboard(auth.currentUser);
        } else {
            gateMessage.textContent = 'The email is not verified yet. Open the verification link and check again.';
        }
    } catch (error) {
        console.error('Could not refresh account verification:', error);
        gateMessage.textContent = error.message || 'Account verification could not be refreshed.';
    }
});

async function activateDashboard(user) {
    gate.hidden = true;
    dashboard.hidden = false;
    signOutButton.hidden = false;
    try {
        const snapshot = await getDoc(doc(db, 'site', 'home'));
        if (snapshot.exists() && snapshot.data().content) {
            content = snapshot.data().content;
            if (content.products.description === 'Explore our deployed software — click any product to visit it live') {
                content.products.description = DEFAULT_SITE_CONTENT.products.description;
            }
        }
    } catch (error) {
        console.error('Could not load homepage content for administration:', error);
        setStatus(error.message || 'Homepage content could not be loaded.', true);
    }
    renderContentEditor();
    await loadAdminProducts();
    subscribeToAdminMembers();
    subscribeToAdminInquiries();
    subscribeToAdminReviews();
}

onAuthStateChanged(auth, async user => {
    if (!user) {
        stopAdminSubscriptions();
        gate.hidden = false;
        dashboard.hidden = true;
        gateSignOutButton.hidden = true;
        gateMessage.textContent = 'Sign in with the specified admin email to manage the public homepage.';
        gateAccountLink.hidden = false;
        gateAccountLink.textContent = 'Sign in as administrator';
        verifyAgainButton.hidden = true;
        resendVerificationButton.hidden = true;
        return;
    }

    try {
        await reload(user);
    } catch (error) {
        console.error('Could not refresh account state:', error);
        gate.hidden = false;
        dashboard.hidden = true;
        gateMessage.textContent = error.message || 'Could not refresh your account. Reload this page and try again.';
        gateSignOutButton.hidden = false;
        return;
    }
    const isSpecifiedEmail = user.email?.toLowerCase() === ADMIN_EMAIL;
    if (!isSpecifiedEmail) {
        stopAdminSubscriptions();
        gate.hidden = false;
        dashboard.hidden = true;
        const memberAreaUrl = ['localhost', '127.0.0.1'].includes(window.location.hostname)
            ? new URL('../public/member.html', window.location.href).href
            : 'https://avitechcorp.github.io/AviTech/public/member.html';
        window.location.replace(memberAreaUrl);
        verifyAgainButton.hidden = true;
        resendVerificationButton.hidden = true;
        return;
    }
    if (!user.emailVerified) {
        stopAdminSubscriptions();
        gate.hidden = false;
        dashboard.hidden = true;
        signOutButton.hidden = false;
        gateSignOutButton.hidden = false;
        gateMessage.textContent = `Verify ${ADMIN_EMAIL} using the link sent by email before accessing the admin dashboard.`;
        gateAccountLink.hidden = false;
        gateAccountLink.textContent = 'Open account page';
        verifyAgainButton.hidden = false;
        resendVerificationButton.hidden = false;
        return;
    }
    gateAccountLink.hidden = true;
    verifyAgainButton.hidden = true;
    resendVerificationButton.hidden = true;
    gateSignOutButton.hidden = true;
    try {
        document.getElementById('adminEmailLabel').textContent = user.email || '';
        document.getElementById('settingsAdminEmail').textContent = user.email || '';
        await user.getIdToken(true);
        await activateDashboard(user);
    } catch (error) {
        console.error('Could not open admin dashboard:', error);
        gate.hidden = false;
        dashboard.hidden = true;
        gateMessage.textContent = error.message || 'Could not load the admin dashboard.';
    }
});

renderContentEditor();
