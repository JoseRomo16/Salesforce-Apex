public with sharing class AccountLevelController {
    
    // Wrapper class to return results
    public class UpdateResult {
        @AuraEnabled public Integer successCount { get; set; }
        @AuraEnabled public List<String> errorMessages { get; set; }
        
        public UpdateResult() {
            this.successCount = 0;
            this.errorMessages = new List<String>();
        }
    }

    @AuraEnabled(cacheable=true)
    public static List<Account> getAccounts() {
        // Query required fields and inner query for Opportunities
        return [
            SELECT Id, Name, Phone, LastModifiedBy.Name, LastModifiedDate, OwnerId, Owner.Name, Level__c, Type,
                   (SELECT Id, StageName FROM Opportunities)
            FROM Account
            WHERE Level__c IN ('Level 1', 'Level 2')
            WITH SECURITY_ENFORCED
        ];
    }

    @AuraEnabled
    public static UpdateResult updateAccountLevels(List<Id> accountIds) {
        UpdateResult result = new UpdateResult();
        
        if (accountIds == null || accountIds.isEmpty()) {
            return result;
        }

        List<Account> accountsToUpdate = new List<Account>();

        // Query the accounts applying the inner query to identify 'Closed Won' opportunities
        for (Account acc : [
            SELECT Id, Name, Level__c, Type, 
                   (SELECT Id, StageName FROM Opportunities WHERE StageName = 'Closed Won') 
            FROM Account 
            WHERE Id IN :accountIds
            WITH SECURITY_ENFORCED
        ]) {
            String currentLevel = acc.Level__c;
            String newLevel = (currentLevel == 'Level 1') ? 'Level 2' : 'Level 1';
            
            // Regla de Negocio 1: Excluir a las cuentas que tengan Oportunidades en 'Closed Won'
            if (!acc.Opportunities.isEmpty()) {
                result.errorMessages.add('Error (' + acc.Name + '): No se puede actualizar porque tiene Oportunidades en "Closed Won".');
                continue;
            }
            
            // Regla de Negocio 2: Excluir de "Level 2" a "Level 1" si Type = 'Customer Direct'
            if (currentLevel == 'Level 2' && acc.Type == 'Customer Direct') {
                result.errorMessages.add('Error (' + acc.Name + '): No se puede degradar a "Level 1" porque su tipo es "Customer Direct".');
                continue;
            }
            
            acc.Level__c = newLevel;
            accountsToUpdate.add(acc);
        }

        // Éxito Parcial (Partial Success) usando Database.update
        if (!accountsToUpdate.isEmpty()) {
            Database.SaveResult[] srList = Database.update(accountsToUpdate, false);
            
            for (Integer i = 0; i < srList.size(); i++) {
                if (srList[i].isSuccess()) {
                    result.successCount++;
                } else {
                    for(Database.Error err : srList[i].getErrors()) {
                        result.errorMessages.add('Error en DB (' + accountsToUpdate[i].Name + '): ' + err.getMessage());
                    }
                }
            }
        }
        
        return result;
    }
}
