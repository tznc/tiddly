import «org-outline.types»

theorem swap_perm {lines : Array String} {i j k : Nat} (h₁ : i ≤ j) (h₂ : j ≤ k) :
    (lines.extract j k ++ lines.extract i j).toList.Perm (lines.extract i k).toList := by
  have h : lines.extract i j ++ lines.extract j k = lines.extract i k := by grind
  rw [← h, Array.toList_append, Array.toList_append]
  exact List.perm_append_comm

/-- A line that is not the file's final empty line is inside the subtree of the heading above it. -/
theorem lt_subtreeEnd {lines : Array String} {line head stop : Int} (h₀ : 0 ≤ line) (h₁ : head < stop)
    (hh : 0 ≤ head) (text : ∀ k : Nat, head < k → k ≤ line → level lines[k]! = 0)
    (hs : stop = lines.size ∨ ¬level lines[stop.toNat]! = 0 ∨ stop = (lines.size : Int) - 1 ∧ lines[stop.toNat]! = "")
    (hne : ¬lines[line.toNat]! = "") (hl : line < lines.size) : line < stop := by
  by_contra h
  rcases hs with hs | hs | ⟨hs, he⟩
  · omega
  · exact hs (text stop.toNat (by omega) (by omega))
  · exact hne ((show line = stop by omega) ▸ he)
