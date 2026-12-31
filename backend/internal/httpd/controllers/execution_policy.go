package controllers

import (
	"errors"
	"net/http"

	"github.com/aoagents/agent-orchestrator/backend/internal/httpd/envelope"
	"github.com/aoagents/agent-orchestrator/backend/internal/service/executionpolicy"
)

func (c *SettingsController) executionPolicy(w http.ResponseWriter, r *http.Request) {
	if !apiProviderLocal(w, r, c.DataDir) {
		return
	}
	var req executionpolicy.Request
	if !decodeConversationBodyLimit(w, r, &req, 64<<10) {
		return
	}
	result, err := executionpolicy.Resolve(c.DataDir, req)
	if errors.Is(err, executionpolicy.ErrConflict) {
		envelope.WriteAPIError(w, r, http.StatusConflict, "conflict", "EXECUTION_POLICY_CHANGED", "Execution policy changed; reload before saving", nil)
		return
	}
	if errors.Is(err, executionpolicy.ErrInvalid) {
		envelope.WriteAPIError(w, r, http.StatusBadRequest, "validation", "EXECUTION_POLICY_INVALID", "Invalid execution policy", nil)
		return
	}
	if err != nil {
		envelope.WriteAPIError(w, r, http.StatusServiceUnavailable, "unavailable", "EXECUTION_POLICY_UNAVAILABLE", "Execution policy unavailable", nil)
		return
	}
	envelope.WriteJSON(w, http.StatusOK, result)
}

// executionRoute selects only from an observed native catalog. The native
// model/config endpoints still confirm entitlements and the exact applied
// settings; this endpoint never starts a session or a model turn.
func (c *SettingsController) executionRoute(w http.ResponseWriter,r *http.Request){
 if !apiProviderLocal(w,r,c.DataDir){return}
 var req executionpolicy.RouteRequest
 if !decodeConversationBodyLimit(w,r,&req,256<<10){return}
 result,err:=req.Resolve()
 if err!=nil{
  envelope.WriteAPIError(w,r,http.StatusBadRequest,"validation","EXECUTION_ROUTE_INVALID","No advertised model satisfies the execution policy. Check the model and reasoning locks and live provider choices.",nil);return
 }
 envelope.WriteJSON(w,http.StatusOK,result)
}
