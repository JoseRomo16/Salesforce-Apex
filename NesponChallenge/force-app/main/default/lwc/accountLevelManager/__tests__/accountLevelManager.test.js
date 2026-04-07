import { createElement } from 'lwc';
import AccountLevelManager from 'c/accountLevelManager';
import getAccounts from '@salesforce/apex/AccountLevelController.getAccounts';
import updateAccountLevels from '@salesforce/apex/AccountLevelController.updateAccountLevels';
import { refreshApex } from '@salesforce/apex';

// Mock Apex wire adapter
jest.mock(
    '@salesforce/apex/AccountLevelController.getAccounts',
    () => {
        const { createApexTestWireAdapter } = require('@salesforce/sfdx-lwc-jest');
        return { default: createApexTestWireAdapter(jest.fn()) };
    },
    { virtual: true }
);

// Mock Apex imperative method
jest.mock(
    '@salesforce/apex/AccountLevelController.updateAccountLevels',
    () => ({ default: jest.fn() }),
    { virtual: true }
);

// Mock refreshApex
jest.mock(
    '@salesforce/apex',
    () => ({ refreshApex: jest.fn().mockResolvedValue() }),
    { virtual: true }
);

// Mock ShowToastEvent
jest.mock(
    'lightning/platformShowToastEvent',
    () => {
        return {
            ShowToastEvent: jest.fn().mockImplementation((config) => {
                return new CustomEvent('lightning__showtoast', {
                    detail: config
                });
            })
        };
    },
    { virtual: true }
);

// ===================== TEST DATA =====================

// Helper to generate N accounts for a given level
function generateAccounts(level, count, startIndex = 1) {
    const accounts = [];
    for (let i = startIndex; i < startIndex + count; i++) {
        accounts.push({
            Id: `001${level.replace(' ', '')}${String(i).padStart(4, '0')}`,
            Name: `Account ${level} - ${i}`,
            Phone: `555-000-${String(i).padStart(4, '0')}`,
            Level__c: level,
            Type: 'Prospect',
            OwnerId: `005Owner${String((i % 3) + 1).padStart(4, '0')}`,
            Owner: { Name: `Owner ${(i % 3) + 1}` },
            LastModifiedBy: { Name: `Admin User` },
            LastModifiedDate: '2026-01-15T10:00:00.000Z',
            Opportunities: []
        });
    }
    return accounts;
}

// Base mock data: 7 Level 1 + 6 Level 2 = 13 accounts (tests pagination with PAGE_SIZE=5)
const MOCK_ACCOUNTS_LEVEL1 = generateAccounts('Level 1', 7);
const MOCK_ACCOUNTS_LEVEL2 = generateAccounts('Level 2', 6);

// Account with Closed Won opportunity
const ACCOUNT_CLOSED_WON = {
    Id: '001ClosedWon0001',
    Name: 'Closed Won Account',
    Phone: '555-999-0001',
    Level__c: 'Level 1',
    Type: 'Prospect',
    OwnerId: '005Owner0001',
    Owner: { Name: 'Owner 1' },
    LastModifiedBy: { Name: 'Admin User' },
    LastModifiedDate: '2026-01-15T10:00:00.000Z',
    Opportunities: [{ Id: '006CW001', StageName: 'Closed Won' }]
};

// Account with Customer Direct type at Level 2
const ACCOUNT_CUSTOMER_DIRECT = {
    Id: '001CustDirect001',
    Name: 'Customer Direct Account',
    Phone: '555-888-0001',
    Level__c: 'Level 2',
    Type: 'Customer Direct',
    OwnerId: '005Owner0002',
    Owner: { Name: 'Owner 2' },
    LastModifiedBy: { Name: 'Admin User' },
    LastModifiedDate: '2026-01-15T10:00:00.000Z',
    Opportunities: []
};

const ALL_MOCK_DATA = [...MOCK_ACCOUNTS_LEVEL1, ...MOCK_ACCOUNTS_LEVEL2];

// ===================== HELPERS =====================

function flushPromises() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function createComponent() {
    const element = createElement('c-account-level-manager', {
        is: AccountLevelManager
    });
    document.body.appendChild(element);
    return element;
}

// ===================== TEST SUITE =====================

describe('c-account-level-manager', () => {
    afterEach(() => {
        while (document.body.firstChild) {
            document.body.removeChild(document.body.firstChild);
        }
        jest.clearAllMocks();
    });

    // ==========================================
    // 1. DATA LOADING & WIRE TESTS
    // ==========================================
    describe('Wire - Data Loading', () => {
        it('should render spinner while loading', () => {
            const element = createComponent();
            const spinner = element.shadowRoot.querySelector('lightning-spinner');
            expect(spinner).not.toBeNull();
        });

        it('should load and display accounts from wire adapter', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            expect(datatables).toHaveLength(2);

            // Level 1 table: first page = 5 records (out of 7)
            expect(datatables[0].data).toHaveLength(5);
            // Level 2 table: first page = 5 records (out of 6)
            expect(datatables[1].data).toHaveLength(5);
        });

        it('should flatten LastModifiedBy.Name into LastModifiedByName', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            const firstRow = datatables[0].data[0];
            expect(firstRow.LastModifiedByName).toBe('Admin User');
        });

        it('should show error toast when wire returns error', async () => {
            const element = createComponent();
            const toastHandler = jest.fn();
            element.addEventListener('lightning__showtoast', toastHandler);

            getAccounts.error();
            await flushPromises();

            expect(toastHandler).toHaveBeenCalled();
            expect(toastHandler.mock.calls[0][0].detail.variant).toBe('error');
        });

        it('should hide spinner after data loads', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const spinner = element.shadowRoot.querySelector('lightning-spinner');
            expect(spinner).toBeNull();
        });

        it('should build owner options for the combobox including All Owners', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const combobox = element.shadowRoot.querySelector('lightning-combobox');
            expect(combobox).not.toBeNull();
            // First option should be "All Owners"
            expect(combobox.options[0].label).toBe('All Owners');
            expect(combobox.options[0].value).toBe('');
        });
    });

    // ==========================================
    // 2. PAGINATION TESTS
    // ==========================================
    describe('Pagination', () => {
        it('should show page 1 of 2 for Level 1 with 7 records (PAGE_SIZE=5)', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            // Find pagination text for Level 1
            const spans = element.shadowRoot.querySelectorAll('span');
            const pageLv1Text = spans[0].textContent;
            expect(pageLv1Text).toContain('1');
            expect(pageLv1Text).toContain('2');
        });

        it('should navigate to next page for Level 1', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            expect(datatables[0].data).toHaveLength(5);

            // Click Next for Level 1 (first "Next" button)
            const buttons = element.shadowRoot.querySelectorAll('lightning-button');
            // buttons: [Update, Previous Lv1, Next Lv1, Previous Lv2, Next Lv2]
            const nextLv1 = Array.from(buttons).find(
                (b) => b.label === 'Next' && !b.disabled
            );
            nextLv1.click();
            await flushPromises();

            // Page 2 should show remaining 2 records
            expect(datatables[0].data).toHaveLength(2);
        });

        it('should navigate back to previous page for Level 1', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            // Go to page 2
            const buttons = element.shadowRoot.querySelectorAll('lightning-button');
            const nextLv1 = Array.from(buttons).find(
                (b) => b.label === 'Next' && !b.disabled
            );
            nextLv1.click();
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            expect(datatables[0].data).toHaveLength(2);

            // Go back to page 1
            const prevLv1 = Array.from(
                element.shadowRoot.querySelectorAll('lightning-button')
            ).find((b) => b.label === 'Previous' && !b.disabled);
            prevLv1.click();
            await flushPromises();

            expect(datatables[0].data).toHaveLength(5);
        });

        it('should disable Previous button on first page', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const buttons = element.shadowRoot.querySelectorAll('lightning-button');
            const previousButtons = Array.from(buttons).filter(
                (b) => b.label === 'Previous'
            );
            // Both Previous buttons should be disabled on page 1
            previousButtons.forEach((btn) => {
                expect(btn.disabled).toBe(true);
            });
        });

        it('should disable Next button on last page', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            // Navigate Level 1 to last page
            const nextLv1 = Array.from(
                element.shadowRoot.querySelectorAll('lightning-button')
            ).find((b) => b.label === 'Next' && !b.disabled);
            nextLv1.click();
            await flushPromises();

            // Now the first Next button should be disabled (Level 1 is on last page)
            const allNextButtons = Array.from(
                element.shadowRoot.querySelectorAll('lightning-button')
            ).filter((b) => b.label === 'Next');
            // Level 1 Next should be disabled
            expect(allNextButtons[0].disabled).toBe(true);
        });

        it('should paginate Level 2 independently from Level 1', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');

            // Level 2 starts with 5 records on page 1
            expect(datatables[1].data).toHaveLength(5);

            // Navigate Level 2 to page 2
            const buttons = element.shadowRoot.querySelectorAll('lightning-button');
            const nextButtons = Array.from(buttons).filter(
                (b) => b.label === 'Next' && !b.disabled
            );
            // The second non-disabled Next button should be Level 2's
            const nextLv2 = nextButtons[nextButtons.length - 1];
            nextLv2.click();
            await flushPromises();

            // Level 2 page 2 should show 1 record (6 total, 5 on page 1)
            expect(datatables[1].data).toHaveLength(1);
            // Level 1 should still show 5 (unchanged)
            expect(datatables[0].data).toHaveLength(5);
        });
    });

    // ==========================================
    // 3. FILTER TESTS
    // ==========================================
    describe('Filters', () => {
        it('should filter accounts by name', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const nameInput = element.shadowRoot.querySelector('lightning-input[data-id="search-name"]');
            nameInput.value = 'Account Level 1 - 1';
            nameInput.dispatchEvent(new CustomEvent('change', { detail: { value: 'Account Level 1 - 1' } }));
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            // Should match "Account Level 1 - 1" only in Level 1 table
            expect(datatables[0].data.length).toBeGreaterThan(0);
            datatables[0].data.forEach((row) => {
                expect(row.Name.toLowerCase()).toContain('account level 1 - 1');
            });
        });

        it('should filter accounts by owner', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const combobox = element.shadowRoot.querySelector('lightning-combobox');
            const targetOwnerId = ALL_MOCK_DATA[0].OwnerId;
            combobox.dispatchEvent(
                new CustomEvent('change', { detail: { value: targetOwnerId } })
            );
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            // All shown records should belong to selected owner
            datatables[0].data.forEach((row) => {
                expect(row.OwnerId).toBe(targetOwnerId);
            });
        });
    });

    // ==========================================
    // 4. SORTING TESTS
    // ==========================================
    describe('Sorting', () => {
        it('should sort Level 1 accounts descending by Name', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('sort', {
                    detail: { fieldName: 'Name', sortDirection: 'desc' }
                })
            );
            await flushPromises();

            const firstItem = datatables[0].data[0];
            const secondItem = datatables[0].data[1];
            expect(firstItem.Name >= secondItem.Name).toBe(true);
        });

        it('should sort Level 2 accounts independently', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[1].dispatchEvent(
                new CustomEvent('sort', {
                    detail: { fieldName: 'Name', sortDirection: 'desc' }
                })
            );
            await flushPromises();

            const firstItem = datatables[1].data[0];
            const secondItem = datatables[1].data[1];
            expect(firstItem.Name >= secondItem.Name).toBe(true);
        });
    });

    // ==========================================
    // 5. ROW SELECTION & MODAL TESTS
    // ==========================================
    describe('Row Selection & Modal', () => {
        it('should disable Update button when no rows selected', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const updateBtn = element.shadowRoot.querySelector(
                'lightning-button[title="Update Account Level"]'
            );
            expect(updateBtn.disabled).toBe(true);
        });

        it('should enable Update button when rows are selected', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            // Select rows from Level 1 table
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: {
                        selectedRows: [ALL_MOCK_DATA[0]]
                    }
                })
            );
            await flushPromises();

            const updateBtn = element.shadowRoot.querySelector(
                'lightning-button[title="Update Account Level"]'
            );
            expect(updateBtn.disabled).toBe(false);
        });

        it('should open modal when Update button is clicked', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            // Select a row
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0]] }
                })
            );
            await flushPromises();

            // Click Update
            const updateBtn = element.shadowRoot.querySelector(
                'lightning-button[title="Update Account Level"]'
            );
            updateBtn.click();
            await flushPromises();

            // Modal should be visible
            const modal = element.shadowRoot.querySelector('section[role="dialog"]');
            expect(modal).not.toBeNull();
        });

        it('should close modal when Cancel is clicked', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            // Select and open modal
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0]] }
                })
            );
            await flushPromises();

            const updateBtn = element.shadowRoot.querySelector(
                'lightning-button[title="Update Account Level"]'
            );
            updateBtn.click();
            await flushPromises();

            // Click Cancel
            const cancelBtn = element.shadowRoot.querySelector('button.slds-button_neutral');
            cancelBtn.click();
            await flushPromises();

            const modal = element.shadowRoot.querySelector('section[role="dialog"]');
            expect(modal).toBeNull();
        });

        it('should show correct count of selected accounts in modal', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            // Select 2 rows from Level 1 and 1 from Level 2
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0], ALL_MOCK_DATA[1]] }
                })
            );
            datatables[1].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[7]] }
                })
            );
            await flushPromises();

            // Open modal
            const updateBtn = element.shadowRoot.querySelector(
                'lightning-button[title="Update Account Level"]'
            );
            updateBtn.click();
            await flushPromises();

            const modalContent = element.shadowRoot.querySelector('.slds-modal__content p');
            expect(modalContent.textContent).toContain('3');
        });
    });

    // ==========================================
    // 6. UPDATE - ÉXITO COMPLETO
    // ==========================================
    describe('Update - Full Success', () => {
        it('should call updateAccountLevels and show success toast', async () => {
            const element = createComponent();
            const toastHandler = jest.fn();
            element.addEventListener('lightning__showtoast', toastHandler);

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            // Select 2 accounts
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0], ALL_MOCK_DATA[1]] }
                })
            );
            await flushPromises();

            // Mock successful response
            updateAccountLevels.mockResolvedValue({
                successCount: 2,
                errorMessages: []
            });

            // Open modal and confirm
            const updateBtn = element.shadowRoot.querySelector(
                'lightning-button[title="Update Account Level"]'
            );
            updateBtn.click();
            await flushPromises();

            const confirmBtn = element.shadowRoot.querySelector('button.slds-button_brand');
            confirmBtn.click();
            await flushPromises();

            // Verify Apex was called with correct IDs
            expect(updateAccountLevels).toHaveBeenCalledWith({
                accountIds: [ALL_MOCK_DATA[0].Id, ALL_MOCK_DATA[1].Id]
            });

            // Verify success toast
            expect(toastHandler).toHaveBeenCalled();
            const toastEvent = toastHandler.mock.calls[0][0].detail;
            expect(toastEvent.variant).toBe('success');
            expect(toastEvent.message).toContain('2');

            // Verify refreshApex was called
            expect(refreshApex).toHaveBeenCalled();
        });

        it('should clear selections after successful update', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0]] }
                })
            );
            await flushPromises();

            updateAccountLevels.mockResolvedValue({
                successCount: 1,
                errorMessages: []
            });

            // Open modal and confirm
            element.shadowRoot
                .querySelector('lightning-button[title="Update Account Level"]')
                .click();
            await flushPromises();
            element.shadowRoot.querySelector('button.slds-button_brand').click();
            await flushPromises();

            // Update button should be disabled again (selections cleared)
            const updateBtn = element.shadowRoot.querySelector(
                'lightning-button[title="Update Account Level"]'
            );
            expect(updateBtn.disabled).toBe(true);
        });
    });

    // ==========================================
    // 7. BUSINESS RULE: CLOSED WON
    // ==========================================
    describe('Business Rule - Closed Won', () => {
        it('should show error toast for accounts with Closed Won opportunities', async () => {
            const element = createComponent();
            const toastHandler = jest.fn();
            element.addEventListener('lightning__showtoast', toastHandler);

            const dataWithClosedWon = [...ALL_MOCK_DATA, ACCOUNT_CLOSED_WON];
            getAccounts.emit(dataWithClosedWon);
            await flushPromises();

            // Select the Closed Won account
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ACCOUNT_CLOSED_WON] }
                })
            );
            await flushPromises();

            // Mock response: server rejects with Closed Won error
            updateAccountLevels.mockResolvedValue({
                successCount: 0,
                errorMessages: [
                    'Error (Closed Won Account): No se puede actualizar porque tiene Oportunidades en "Closed Won".'
                ]
            });

            // Confirm update
            element.shadowRoot
                .querySelector('lightning-button[title="Update Account Level"]')
                .click();
            await flushPromises();
            element.shadowRoot.querySelector('button.slds-button_brand').click();
            await flushPromises();

            // Should show error toast with Closed Won message
            const errorToasts = toastHandler.mock.calls.filter(
                (call) => call[0].detail.variant === 'error'
            );
            expect(errorToasts.length).toBeGreaterThan(0);
            expect(errorToasts[0][0].detail.message).toContain('Closed Won');
        });
    });

    // ==========================================
    // 8. BUSINESS RULE: CUSTOMER DIRECT
    // ==========================================
    describe('Business Rule - Customer Direct', () => {
        it('should show error toast when trying to downgrade Customer Direct from Level 2', async () => {
            const element = createComponent();
            const toastHandler = jest.fn();
            element.addEventListener('lightning__showtoast', toastHandler);

            const dataWithCustDirect = [...ALL_MOCK_DATA, ACCOUNT_CUSTOMER_DIRECT];
            getAccounts.emit(dataWithCustDirect);
            await flushPromises();

            // Select the Customer Direct account from Level 2 table
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[1].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ACCOUNT_CUSTOMER_DIRECT] }
                })
            );
            await flushPromises();

            // Mock response: server rejects with Customer Direct error
            updateAccountLevels.mockResolvedValue({
                successCount: 0,
                errorMessages: [
                    'Error (Customer Direct Account): No se puede degradar a "Level 1" porque su tipo es "Customer Direct".'
                ]
            });

            // Confirm update
            element.shadowRoot
                .querySelector('lightning-button[title="Update Account Level"]')
                .click();
            await flushPromises();
            element.shadowRoot.querySelector('button.slds-button_brand').click();
            await flushPromises();

            // Should show error toast with Customer Direct message
            const errorToasts = toastHandler.mock.calls.filter(
                (call) => call[0].detail.variant === 'error'
            );
            expect(errorToasts.length).toBeGreaterThan(0);
            expect(errorToasts[0][0].detail.message).toContain('Customer Direct');
        });
    });

    // ==========================================
    // 9. PARTIAL SUCCESS
    // ==========================================
    describe('Partial Success', () => {
        it('should show both success and error toasts for partial success', async () => {
            const element = createComponent();
            const toastHandler = jest.fn();
            element.addEventListener('lightning__showtoast', toastHandler);

            const mixedData = [...ALL_MOCK_DATA, ACCOUNT_CLOSED_WON, ACCOUNT_CUSTOMER_DIRECT];
            getAccounts.emit(mixedData);
            await flushPromises();

            // Select multiple accounts: 1 normal Level 1 + 1 Closed Won
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: {
                        selectedRows: [ALL_MOCK_DATA[0], ACCOUNT_CLOSED_WON]
                    }
                })
            );
            await flushPromises();

            // Mock partial success: 1 succeeds, 1 fails
            updateAccountLevels.mockResolvedValue({
                successCount: 1,
                errorMessages: [
                    'Error (Closed Won Account): No se puede actualizar porque tiene Oportunidades en "Closed Won".'
                ]
            });

            // Confirm update
            element.shadowRoot
                .querySelector('lightning-button[title="Update Account Level"]')
                .click();
            await flushPromises();
            element.shadowRoot.querySelector('button.slds-button_brand').click();
            await flushPromises();

            // Should have both success and error toasts
            const successToasts = toastHandler.mock.calls.filter(
                (call) => call[0].detail.variant === 'success'
            );
            const errorToasts = toastHandler.mock.calls.filter(
                (call) => call[0].detail.variant === 'error'
            );

            expect(successToasts.length).toBe(1);
            expect(successToasts[0][0].detail.message).toContain('1');
            expect(errorToasts.length).toBe(1);
            expect(errorToasts[0][0].detail.message).toContain('Closed Won');
        });

        it('should show multiple error toasts for multiple business rule violations', async () => {
            const element = createComponent();
            const toastHandler = jest.fn();
            element.addEventListener('lightning__showtoast', toastHandler);

            const mixedData = [...ALL_MOCK_DATA, ACCOUNT_CLOSED_WON, ACCOUNT_CUSTOMER_DIRECT];
            getAccounts.emit(mixedData);
            await flushPromises();

            // Select accounts from both tables
            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0], ACCOUNT_CLOSED_WON] }
                })
            );
            datatables[1].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ACCOUNT_CUSTOMER_DIRECT] }
                })
            );
            await flushPromises();

            // Mock: 1 success, 2 errors
            updateAccountLevels.mockResolvedValue({
                successCount: 1,
                errorMessages: [
                    'Error (Closed Won Account): No se puede actualizar porque tiene Oportunidades en "Closed Won".',
                    'Error (Customer Direct Account): No se puede degradar a "Level 1" porque su tipo es "Customer Direct".'
                ]
            });

            // Confirm
            element.shadowRoot
                .querySelector('lightning-button[title="Update Account Level"]')
                .click();
            await flushPromises();
            element.shadowRoot.querySelector('button.slds-button_brand').click();
            await flushPromises();

            // 1 success toast + 2 error toasts = 3 total
            expect(toastHandler).toHaveBeenCalledTimes(3);

            const errorToasts = toastHandler.mock.calls.filter(
                (call) => call[0].detail.variant === 'error'
            );
            expect(errorToasts.length).toBe(2);
        });

        it('should refresh data after partial success', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0]] }
                })
            );
            await flushPromises();

            updateAccountLevels.mockResolvedValue({
                successCount: 1,
                errorMessages: ['Some error']
            });

            element.shadowRoot
                .querySelector('lightning-button[title="Update Account Level"]')
                .click();
            await flushPromises();
            element.shadowRoot.querySelector('button.slds-button_brand').click();
            await flushPromises();

            // refreshApex should be called even on partial success
            expect(refreshApex).toHaveBeenCalled();
        });
    });

    // ==========================================
    // 10. ERROR HANDLING
    // ==========================================
    describe('Error Handling', () => {
        it('should show error toast on network/server error during update', async () => {
            const element = createComponent();
            const toastHandler = jest.fn();
            element.addEventListener('lightning__showtoast', toastHandler);

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0]] }
                })
            );
            await flushPromises();

            // Mock server error
            updateAccountLevels.mockRejectedValue({
                body: { message: 'Insufficient access rights' }
            });

            element.shadowRoot
                .querySelector('lightning-button[title="Update Account Level"]')
                .click();
            await flushPromises();
            element.shadowRoot.querySelector('button.slds-button_brand').click();
            await flushPromises();

            const errorToasts = toastHandler.mock.calls.filter(
                (call) => call[0].detail.variant === 'error'
            );
            expect(errorToasts.length).toBe(1);
            expect(errorToasts[0][0].detail.message).toContain('Insufficient access rights');
        });

        it('should hide spinner after error during update', async () => {
            const element = createComponent();

            getAccounts.emit(ALL_MOCK_DATA);
            await flushPromises();

            const datatables = element.shadowRoot.querySelectorAll('lightning-datatable');
            datatables[0].dispatchEvent(
                new CustomEvent('rowselection', {
                    detail: { selectedRows: [ALL_MOCK_DATA[0]] }
                })
            );
            await flushPromises();

            updateAccountLevels.mockRejectedValue({
                body: { message: 'Server Error' }
            });

            element.shadowRoot
                .querySelector('lightning-button[title="Update Account Level"]')
                .click();
            await flushPromises();
            element.shadowRoot.querySelector('button.slds-button_brand').click();
            await flushPromises();

            const spinner = element.shadowRoot.querySelector('lightning-spinner');
            expect(spinner).toBeNull();
        });
    });
});
