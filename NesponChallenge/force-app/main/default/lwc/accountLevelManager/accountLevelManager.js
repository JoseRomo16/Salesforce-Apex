import { LightningElement, track, wire } from 'lwc';
import getAccounts from '@salesforce/apex/AccountLevelController.getAccounts';
import updateAccountLevels from '@salesforce/apex/AccountLevelController.updateAccountLevels';
import { refreshApex } from '@salesforce/apex';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';

const PAGE_SIZE = 5;

const COLUMNS = [
    { label: 'Account Name', fieldName: 'Name', type: 'text', sortable: true },
    { label: 'Phone Number', fieldName: 'Phone', type: 'phone', sortable: false },
    { label: 'Last Modified By', fieldName: 'LastModifiedByName', type: 'text', sortable: false },
    { label: 'Last Modified Date', fieldName: 'LastModifiedDate', type: 'date', sortable: true }
];

export default class AccountLevelManager extends LightningElement {
    columns = COLUMNS;
    isLoading = true;
    
    // Wire Result
    wiredAccountsResult;
    
    // Raw Data
    allAccounts = [];
    
    // Options
    ownerOptions = [];
    
    // Filters
    filterName = '';
    filterPhone = '';
    filterOwner = '';

    // Level 1 variables
    @track paginatedLevel1Accounts = [];
    filteredLevel1 = [];
    selectedRowIdsLv1 = [];
    currentPgLv1 = 1;
    totalPgLv1 = 1;
    sortDirectionLv1 = 'asc';
    sortedByLv1 = 'Name';

    // Level 2 variables
    @track paginatedLevel2Accounts = [];
    filteredLevel2 = [];
    selectedRowIdsLv2 = [];
    currentPgLv2 = 1;
    totalPgLv2 = 1;
    sortDirectionLv2 = 'asc';
    sortedByLv2 = 'Name';

    // Modal
    isModalOpen = false;

    @wire(getAccounts)
    wiredAccounts(result) {
        this.wiredAccountsResult = result;
        if (result.data) {
            // Flatten the relationship values for datatable
            let distinctOwners = new Map();
            this.allAccounts = result.data.map(record => {
                let ownerName = record.Owner ? record.Owner.Name : '';
                distinctOwners.set(record.OwnerId, ownerName);
                return {
                    ...record,
                    LastModifiedByName: record.LastModifiedBy ? record.LastModifiedBy.Name : '',
                    OwnerName: ownerName
                };
            });
            
            // Build options for owner combobox
            this.ownerOptions = Array.from(distinctOwners, ([value, label]) => ({ label, value }));
            this.ownerOptions.unshift({ label: 'All Owners', value: '' });

            this.processData();
            this.isLoading = false;
        } else if (result.error) {
            this.showToast('Error', 'Failed to load accounts', 'error');
            this.isLoading = false;
        }
    }

    processData() {
        // Filter globally
        let level1 = [];
        let level2 = [];

        this.allAccounts.forEach(acc => {
            let passName = this.filterName ? acc.Name.toLowerCase().includes(this.filterName.toLowerCase()) : true;
            let passPhone = this.filterPhone && acc.Phone ? acc.Phone.toLowerCase().includes(this.filterPhone.toLowerCase()) : (!this.filterPhone ? true : false);
            let passOwner = this.filterOwner ? acc.OwnerId === this.filterOwner : true;

            if (passName && passPhone && passOwner) {
                if (acc.Level__c === 'Level 1') {
                    level1.push(acc);
                } else if (acc.Level__c === 'Level 2') {
                    level2.push(acc);
                }
            }
        });

        // Apply sorts
        this.filteredLevel1 = this.sortData(level1, this.sortedByLv1, this.sortDirectionLv1);
        this.filteredLevel2 = this.sortData(level2, this.sortedByLv2, this.sortDirectionLv2);

        // Calculate pages
        this.totalPgLv1 = Math.ceil(this.filteredLevel1.length / PAGE_SIZE) || 1;
        this.totalPgLv2 = Math.ceil(this.filteredLevel2.length / PAGE_SIZE) || 1;
        
        // Reset to page 1 if current page is out of bounds
        if(this.currentPgLv1 > this.totalPgLv1) this.currentPgLv1 = this.totalPgLv1;
        if(this.currentPgLv2 > this.totalPgLv2) this.currentPgLv2 = this.totalPgLv2;

        this.updatePagination();
    }

    updatePagination() {
        let start1 = (this.currentPgLv1 - 1) * PAGE_SIZE;
        this.paginatedLevel1Accounts = this.filteredLevel1.slice(start1, start1 + PAGE_SIZE);

        let start2 = (this.currentPgLv2 - 1) * PAGE_SIZE;
        this.paginatedLevel2Accounts = this.filteredLevel2.slice(start2, start2 + PAGE_SIZE);
    }

    sortData(data, fieldname, direction) {
        let parseData = [...data];
        let isReverse = direction === 'asc' ? 1 : -1;
        parseData.sort((x, y) => {
            x = x[fieldname] ? x[fieldname] : '';
            y = y[fieldname] ? y[fieldname] : '';
            return isReverse * ((x > y) - (y > x));
        });
        return parseData;
    }

    // Filter Handlers
    handleNameChange(event) {
        this.filterName = event.target.value;
        this.processData();
    }
    handlePhoneChange(event) {
        this.filterPhone = event.target.value;
        this.processData();
    }
    handleOwnerChange(event) {
        this.filterOwner = event.detail.value;
        this.processData();
    }

    // Sort Handlers
    handleSortLv1(event) {
        this.sortedByLv1 = event.detail.fieldName;
        this.sortDirectionLv1 = event.detail.sortDirection;
        this.processData();
    }
    handleSortLv2(event) {
        this.sortedByLv2 = event.detail.fieldName;
        this.sortDirectionLv2 = event.detail.sortDirection;
        this.processData();
    }

    // Pagination Handlers
    get isFirstPageLv1() { return this.currentPgLv1 === 1; }
    get isLastPageLv1() { return this.currentPgLv1 >= this.totalPgLv1; }
    handlePreviousLv1() { if(this.currentPgLv1 > 1) { this.currentPgLv1--; this.updatePagination(); } }
    handleNextLv1() { if(this.currentPgLv1 < this.totalPgLv1) { this.currentPgLv1++; this.updatePagination(); } }

    get isFirstPageLv2() { return this.currentPgLv2 === 1; }
    get isLastPageLv2() { return this.currentPgLv2 >= this.totalPgLv2; }
    handlePreviousLv2() { if(this.currentPgLv2 > 1) { this.currentPgLv2--; this.updatePagination(); } }
    handleNextLv2() { if(this.currentPgLv2 < this.totalPgLv2) { this.currentPgLv2++; this.updatePagination(); } }

    // Row selection
    handleRowSelectionLv1(event) {
        let selectedRows = event.detail.selectedRows;
        this.selectedRowIdsLv1 = selectedRows.map(row => row.Id);
    }
    handleRowSelectionLv2(event) {
        let selectedRows = event.detail.selectedRows;
        this.selectedRowIdsLv2 = selectedRows.map(row => row.Id);
    }

    get isUpdateDisabled() {
        return this.selectedRowIdsLv1.length === 0 && this.selectedRowIdsLv2.length === 0;
    }

    get totalSelectedRowsCount() {
        return this.selectedRowIdsLv1.length + this.selectedRowIdsLv2.length;
    }

    // Update Actions
    openModal() {
        this.isModalOpen = true;
    }

    closeModal() {
        this.isModalOpen = false;
    }

    handleConfirmUpdate() {
        this.isModalOpen = false;
        this.isLoading = true;
        
        const allSelectedIds = [...this.selectedRowIdsLv1, ...this.selectedRowIdsLv2];

        updateAccountLevels({ accountIds: allSelectedIds })
            .then((result) => {
                // Handle Success
                if (result.successCount > 0) {
                    this.showToast('Success', `${result.successCount} account(s) were successfully updated.`, 'success');
                }
                
                // Handle Errors
                if (result.errorMessages && result.errorMessages.length > 0) {
                    result.errorMessages.forEach(msg => {
                        this.showToast('Update Failed', msg, 'error');
                    });
                }

                // Clear selection
                this.selectedRowIdsLv1 = [];
                this.selectedRowIdsLv2 = [];
                // Clear selected rows visually from datatable
                const tables = this.template.querySelectorAll('lightning-datatable');
                if(tables) {
                    tables.forEach(table => {
                        table.selectedRows = [];
                    });
                }
                
                // Refresh data
                return refreshApex(this.wiredAccountsResult);
            })
            .catch(error => {
                this.showToast('Error', error.body ? error.body.message : error.message, 'error');
            })
            .finally(() => {
                this.isLoading = false;
            });
    }

    showToast(title, message, variant) {
        this.dispatchEvent(
            new ShowToastEvent({
                title,
                message,
                variant,
                mode: variant === 'error' ? 'sticky' : 'dismissable'
            })
        );
    }
}
