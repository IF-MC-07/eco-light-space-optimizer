import React, { useState, useEffect } from "react";
import { X, Pencil, Shield, Eye, CheckCircle2, Edit as EditIcon } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/utils";
import { useUser, useUpdateUser } from "../hooks";
import { UserRole } from "../types";

interface EditUserModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string;
}

export function EditUserModal({ isOpen, onClose, userId }: EditUserModalProps) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole | string>(UserRole.ADMIN);

  const { data: userData, isLoading: isLoadingUser } = useUser(userId || "");
  const { mutate: updateUser, isPending, error } = useUpdateUser();
  const isUpdating = isPending;

  useEffect(() => {
    if (userData?.data) {
      setName(userData.data.name || "");
      setEmail(userData.data.email || "");
      setRole(userData.data.role || UserRole.ADMIN);
    }
  }, [userData]);

  if (!isOpen) return null;

  const handleUpdate = () => {
    if (!userId) return;
    updateUser(
      { id: userId, payload: { name, email, role } },
      {
        onSuccess: () => {
          onClose();
        }
      }
    );
  };

  const userInitial = name ? name.substring(0, 2).toUpperCase() : "U";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-sm p-4">
      <div 
        className="bg-white rounded-3xl shadow-2xl w-full max-w-[540px] max-h-[90vh] overflow-y-auto flex flex-col p-5 sm:p-8 xl:p-10 relative animate-in fade-in zoom-in-95 duration-200"
        role="dialog"
        aria-modal="true"
      >
        <div className="flex justify-between items-start gap-3 mb-6">
          <div className="min-w-0">
            <h2 className="font-heading text-xl sm:text-2xl font-bold text-secondary-dark mb-1">Edit User</h2>
            <p className="text-secondary-light text-sm">Update employee details and system access permissions.</p>
          </div>
          <button 
            onClick={onClose}
            className="text-secondary-dark hover:text-primary transition-colors p-1 min-w-[44px] min-h-[44px] xl:min-w-0 xl:min-h-0 flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-100 text-red-600 rounded-lg text-sm">
            Error updating user. Please try again.
          </div>
        )}

        {isLoadingUser ? (
          <div className="py-10 text-center text-secondary-light">Loading user details...</div>
        ) : (
          <>
            {/* Profile Header */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6 mb-6 xl:mb-8">
              <div className="relative">
                <div className="w-20 h-20 rounded-xl overflow-hidden border-2 border-primary-dark">
                  <div className="w-full h-full bg-secondary-dark flex items-center justify-center text-white font-bold text-xl">
                    {userData?.data?.avatar ? (
                      <img 
                        src={userData.data.avatar} 
                        alt={name} 
                        className="w-full h-full object-cover" 
                      />
                    ) : (
                      userInitial
                    )}
                  </div>
                </div>
                <button className="absolute -bottom-2 -right-2 w-7 h-7 bg-primary-dark text-white rounded-full flex items-center justify-center shadow-sm border-2 border-white hover:bg-primary transition-colors">
                  <Pencil className="w-3 h-3" />
                </button>
              </div>
              <div>
                <h3 className="font-heading text-xl font-bold text-secondary-dark mb-1">{name || "User"}</h3>
                <p className="text-sm text-secondary-light mb-2">{email}</p>
                <span className="text-[10px] font-bold text-primary-dark uppercase tracking-widest bg-[#86EFAC] px-2 py-1 rounded">
                  {userData?.data?.status || "Active Account"}
                </span>
              </div>
            </div>

            {/* Form Inputs */}
            <div className="space-y-6 mb-6 xl:mb-8">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest">Full Name</label>
                  <input 
                    type="text" 
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-[#E2E8F0] bg-opacity-60 border-none rounded-lg text-base text-secondary-dark focus:outline-none focus:ring-2 focus:ring-primary/50 px-4 py-3.5"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[11px] font-bold text-secondary-dark uppercase tracking-widest">Email Address</label>
                  <input 
                    type="email" 
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-[#E2E8F0] bg-opacity-60 border-none rounded-lg text-base text-secondary-dark focus:outline-none focus:ring-2 focus:ring-primary/50 px-4 py-3.5"
                  />
                </div>
              </div>
            </div>

            {/* Roles */}
            <div className="mb-6 xl:mb-8">
              <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                <label className="text-[13px] font-bold text-secondary-dark">Access Role Assignment</label>
                <a href="#" className="text-[11px] font-bold text-primary-dark hover:underline">Permissions Required</a>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Admin Card */}
                <div 
                  onClick={() => setRole(UserRole.ADMIN)}
                  className={cn(
                    "p-4 rounded-xl cursor-pointer transition-all border-2 relative flex flex-col",
                    role === UserRole.ADMIN 
                      ? "border-primary-dark bg-[#F5F7F5]" 
                      : "border-transparent bg-[#F8FAFC] hover:bg-[#F1F5F9]"
                  )}
                >
                  <div className="w-10 h-10 rounded-lg bg-[#bbf7d0] text-primary-dark flex items-center justify-center mb-4">
                    <Shield className="w-5 h-5" />
                  </div>
                  <h4 className="font-bold text-secondary-dark mb-1">Admin</h4>
                  <p className="text-[11px] text-secondary-light leading-relaxed">Full control over all system settings and users.</p>
                  {role === UserRole.ADMIN && (
                    <CheckCircle2 className="w-5 h-5 text-primary-dark absolute top-4 right-4 fill-primary-dark/20" />
                  )}
                </div>

                {/* Mahasiswa Card */}
                <div 
                  onClick={() => setRole(UserRole.MAHASISWA)}
                  className={cn(
                    "p-4 rounded-xl cursor-pointer transition-all border-2 relative flex flex-col",
                    role === UserRole.MAHASISWA 
                      ? "border-primary-dark bg-[#F5F7F5]" 
                      : "border-transparent bg-[#F8FAFC] hover:bg-[#F1F5F9]"
                  )}
                >
                  <div className="w-10 h-10 rounded-lg bg-[#BFDBFE] text-primary-dark flex items-center justify-center mb-4">
                    <Eye className="w-5 h-5" />
                  </div>
                  <h4 className="font-bold text-secondary-dark mb-1">Student</h4>
                  <p className="text-[11px] text-secondary-light leading-relaxed">Read-only access to dashboard and monitoring.</p>
                  {role === UserRole.MAHASISWA && (
                    <CheckCircle2 className="w-5 h-5 text-primary-dark absolute top-4 right-4 fill-primary-dark/20" />
                  )}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 mt-auto pt-4">
              <button 
                onClick={onClose} 
                disabled={isUpdating}
                className="text-sm font-bold text-secondary-dark hover:text-primary transition-colors disabled:opacity-50 min-h-[44px] xl:min-h-0"
              >
                Cancel
              </button>
              <div className="flex space-x-4">
                <Button 
                  onClick={handleUpdate}
                  disabled={isUpdating || !userId}
                  className="bg-primary-dark hover:bg-primary text-white py-3 px-6 min-h-[44px] xl:min-h-0 rounded-lg text-sm font-semibold transition-colors shadow-sm disabled:opacity-50"
                >
                  {isUpdating ? "Saving..." : "Save Changes"}
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
